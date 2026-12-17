/* =====================================================================
 *  KAM Sheets - the sample project
 *  Deterministic dummy data (no Math.random), the folder layout and the four dashboards (js/seeddash.js).
 *    KSSeed.build()          -> { node, files, imagesId }   a "Sample project" folder with Data / Dashboards / Images
 *    KSSeed.loadImages()     -> Promise<[{ name, mime, dataUrl }]>   pictures of the project's images/ folder (browser only)
 *  Pure logic - testable in node.  The workspace decides when to use it (first start, "Load sample project").
 * ===================================================================== */
(function (root, factory) {
    if (typeof module === 'object' && module.exports) module.exports = factory(typeof require === 'function' ? (function () { try { return require('./seeddash.js'); } catch (e) { return null; } })() : null);
    else root.KSSeed = factory(root.KSSeedDash || null);
})(typeof self !== 'undefined' ? self : this, function (SEEDDASH) {
    'use strict';

    const ROOT_ID = 'smp-root';
    const IMG_MAX = 64;                       // how many img-N pictures the loader looks for

    // ---- tiny deterministic random source ----------------------------------------------------------------------
    function rng(seed) {
        let a = seed >>> 0;
        return () => {
            a = (a + 0x6D2B79F5) >>> 0;
            let t = a;
            t = Math.imul(t ^ (t >>> 15), t | 1);
            t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
            return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
        };
    }
    const makePick = (r) => (items, weights) => {
        if (!weights) return items[Math.floor(r() * items.length)];
        let total = 0;
        for (const w of weights) total += w;
        let x = r() * total;
        for (let i = 0; i < items.length; i++) { x -= weights[i]; if (x < 0) return items[i]; }
        return items[items.length - 1];
    };
    const serial = (y, m, d) => Math.round(Date.UTC(y, m - 1, d) / 86400000) + 25569;     // Excel serial of a calendar date
    const col = (c) => String.fromCharCode(65 + c);
    const widths = (list) => { const w = new Array(26).fill(100); list.forEach((x, i) => { w[i] = x; }); return w; };

    // ---- small sheet builder -------------------------------------------------------------------------------------
    /** rows: array of arrays (strings / numbers / '=formulas'); fmt: { colIndex: style } applied to the data rows. */
    function sheet(name, rows, { fmt = {}, width = [], head = true, totalRow = false } = {}) {
        const data = {}, styles = {};
        rows.forEach((r, ri) => r.forEach((v, ci) => {
            if (v === null || v === undefined || v === '') return;
            const id = col(ci) + (ri + 1);
            data[id] = String(v);
            if (ri === 0 && head) styles[id] = { bold: true };
            else {
                if (fmt[ci]) styles[id] = Object.assign({}, fmt[ci]);
                if (totalRow && ri === rows.length - 1) styles[id] = Object.assign({}, styles[id], { bold: true });
            }
        }));
        return { name, data, styles, colWidths: widths(width), view: head ? { fr: 1 } : undefined };
    }
    const book = (sheets) => ({ sheets: sheets.map((s) => { if (!s.view) delete s.view; return s; }), activeSheetIndex: 0 });
    const DATE = { numberFormat: 'date' };
    const GBP0 = { numberFormat: 'currency', currency: 'GBP', decimals: 0 };
    const GBP2 = { numberFormat: 'currency', currency: 'GBP', decimals: 2 };
    const PCT1 = { numberFormat: 'percent', decimals: 1 };
    const PCT0 = { numberFormat: 'percent', decimals: 0 };

    // ---- the data ---------------------------------------------------------------------------------------------------
    const REGIONS = ['North', 'South', 'East', 'West'];
    const PRODUCTS = [
        ['Atlas Laptop 14', 'Hardware', 1199, 10], ['Orbit Monitor 27', 'Hardware', 329, 14],
        ['Pulse Headset', 'Accessories', 129, 16], ['Nimbus Dock', 'Accessories', 189, 12],
        ['Keystone Keyboard', 'Accessories', 99, 14], ['Glide Mouse', 'Accessories', 59, 16],
        ['Vertex Cloud Seat', 'Software', 15, 10], ['Beacon Analytics', 'Software', 39, 8]
    ];
    const SALES_SEED = 842;
    const SEASON = [0.78, 0.72, 0.9, 0.95, 1.0, 1.02, 0.92, 0.86, 1.08, 1.18, 1.4, 1.62];

    function makeSales(seed) {
        const r = rng(seed || SALES_SEED), pick = makePick(r);
        const monthWeights = SEASON.map((s, i) => s * (1 + 0.035 * i));
        const wsum = monthWeights.reduce((a, b) => a + b, 0), TOTAL = 640;
        const counts = monthWeights.map((w) => Math.floor(TOTAL * w / wsum));          // stratified: a smooth seasonal curve
        let short = TOTAL - counts.reduce((a, b) => a + b, 0);
        monthWeights.map((w, i) => [TOTAL * w / wsum - counts[i], i]).sort((a, b) => b[0] - a[0]).forEach(([, i]) => { if (short-- > 0) counts[i]++; });
        const orders = [];
        counts.forEach((cnt, m) => {
            const dim = new Date(Date.UTC(2024, m + 1, 0)).getUTCDate();
            for (let k = 0; k < cnt; k++) {
                const day = 1 + Math.floor(r() * dim);
                const p = pick(PRODUCTS, PRODUCTS.map((x) => x[3]));
                const units = p[1] === 'Software' ? 5 + Math.floor(r() * 36) : p[1] === 'Hardware' ? 1 + Math.floor(r() * (p[0].startsWith('Atlas') ? 4 : 3)) : 1 + Math.floor(r() * 6);
                orders.push({
                    date: serial(2024, m + 1, day), month: m, region: pick(REGIONS, [30, 24, 20, 14]),
                    channel: pick(['Online', 'Retail', 'Partner'], [50, 30, 20]), cat: p[1], product: p[0], units, price: p[2]
                });
            }
        });
        orders.sort((a, b) => a.date - b.date);
        return orders;
    }

    const FIRST = ['Amelia', 'Oliver', 'Zofia', 'Jakub', 'Hannah', 'Lukas', 'Chloé', 'Mateusz', 'Isla', 'Noah', 'Marta', 'Pieter', 'Sofia', 'Daniel', 'Emma', 'Tomasz', 'Freya', 'Leon', 'Anna', 'Jack', 'Maja', 'Felix', 'Ruby', 'Hugo'];
    const LAST = ['Hartley', 'Nowak', 'Brandt', 'Dubois', 'Walker', 'Kowalski', 'Jansen', 'Carter', 'Lefèvre', 'Wiśniewski', 'Morgan', 'Becker', 'Ortega', 'Fischer', 'Bennett', 'Zielińska', 'de Vries', 'Shaw', 'Moreau', 'Lang'];

    function makeCustomers() {
        const r = rng(7311), pick = makePick(r);
        const rows = [];
        for (let i = 0; i < 140; i++) {
            const segment = pick(['Enterprise', 'SMB', 'Startup'], [18, 50, 32]);
            const plan = segment === 'Enterprise' ? pick(['Team', 'Enterprise'], [30, 70]) : segment === 'SMB' ? pick(['Pro', 'Team', 'Free'], [50, 30, 20]) : pick(['Free', 'Pro', 'Team'], [45, 45, 10]);
            const price = { Free: 0, Pro: 29, Team: 99, Enterprise: 399 }[plan];
            const seats = segment === 'Enterprise' ? 3 + Math.floor(r() * 6) : 1;
            rows.push({
                id: '', name: pick(FIRST) + ' ' + pick(LAST), segment,
                country: pick(['United Kingdom', 'Poland', 'Germany', 'United States', 'France', 'Netherlands', 'Spain'], [38, 15, 12, 12, 8, 8, 7]),
                plan, joined: serial(2022, 1, 1) + Math.floor(r() * 1090), mrr: price * seats, status: r() < 0.88 ? 'Active' : 'Churned'
            });
        }
        rows.sort((a, b) => a.joined - b.joined);
        rows.forEach((c, i) => { c.id = 'CUS-' + String(1001 + i); });      // ids follow the join date
        return rows;
    }

    function makeMetrics() {
        const r = rng(4242), rows = [];
        for (let i = 0; i < 24; i++) {
            const t = i / 23, y = 2023 + Math.floor(i / 12), m = (i % 12) + 1;
            const visitors = Math.round((17800 * Math.pow(1.043, i)) * (1 + (r() - 0.5) * 0.08) / 10) * 10;
            const conv = 0.021 + 0.013 * t + (r() - 0.5) * 0.002;
            const signups = Math.round(visitors * conv);
            rows.push({
                month: serial(y, m, 1), visitors, signups,
                mrr: Math.round((12400 + 46000 * Math.pow(t, 1.15)) * (1 + (r() - 0.5) * 0.03) / 10) * 10,
                churn: Math.round((0.038 - 0.019 * t + (r() - 0.5) * 0.004) * 1000) / 1000,
                nps: Math.round(31 + 27 * t + (r() - 0.5) * 4)
            });
        }
        return rows;
    }

    function build() {
        const orders = makeSales();
        const customers = makeCustomers();
        const metrics = makeMetrics();

        // sales_2024.csv
        const salesRows = [['OrderID', 'Date', 'Region', 'Channel', 'Category', 'Product', 'Units', 'UnitPrice', 'Revenue']];
        orders.forEach((o, i) => { const n = i + 2; salesRows.push(['ORD-' + (10001 + i), o.date, o.region, o.channel, o.cat, o.product, o.units, o.price, '=G' + n + '*H' + n]); });
        const sales = book([sheet('Sheet1', salesRows, { fmt: { 1: DATE, 7: GBP2, 8: GBP2 }, width: [95, 100, 80, 85, 105, 150, 70, 100, 110] })]);

        // customers.csv
        const custRows = [['CustomerID', 'Name', 'Segment', 'Country', 'Plan', 'Joined', 'MRR', 'Status']];
        customers.forEach((c) => custRows.push([c.id, c.name, c.segment, c.country, c.plan, c.joined, c.mrr, c.status]));
        const cust = book([sheet('Sheet1', custRows, { fmt: { 5: DATE, 6: GBP0 }, width: [110, 150, 100, 130, 90, 100, 90, 90] })]);

        // monthly_metrics.csv (conversion is a formula)
        const mRows = [['Month', 'Visitors', 'Signups', 'Conversion', 'MRR', 'Churn', 'NPS']];
        metrics.forEach((m, i) => mRows.push([m.month, m.visitors, m.signups, '=C' + (i + 2) + '/B' + (i + 2), m.mrr, m.churn, m.nps]));
        const met = book([sheet('Sheet1', mRows, { fmt: { 0: DATE, 3: { numberFormat: 'percent', decimals: 2 }, 4: GBP0, 5: PCT1 }, width: [100, 90, 90, 100, 100, 80, 70] })]);

        // revenue.xlsx: monthly revenue from the orders, costs per department, profit and margin as formulas
        const monthRev = Array(12).fill(0);
        orders.forEach((o) => { monthRev[o.month] += o.units * o.price; });
        const cr = rng(555);
        const costRows = [['Month', 'Payroll', 'Marketing', 'Infrastructure', 'Other', 'Total']];
        const revRows = [['Month', 'Revenue', 'Costs', 'Profit', 'Margin']];
        for (let m = 0; m < 12; m++) {
            const rev = Math.round(monthRev[m]);
            const payroll = Math.round((15600 + m * 150) / 10) * 10;
            const marketing = Math.round((3400 + rev * 0.07 + cr() * 800) / 10) * 10;
            const infra = Math.round((2500 + m * 70 + cr() * 200) / 10) * 10;
            const other = Math.round((1900 + cr() * 1100) / 10) * 10;
            const n = m + 2;
            costRows.push([serial(2024, m + 1, 1), payroll, marketing, infra, other, '=SUM(B' + n + ':E' + n + ')']);
            revRows.push([serial(2024, m + 1, 1), rev, '=Costs!F' + n, '=B' + n + '-C' + n, '=D' + n + '/B' + n]);
        }
        const revenue = book([
            sheet('Revenue', revRows, { fmt: { 0: { numberFormat: 'date' }, 1: GBP0, 2: GBP0, 3: GBP0, 4: PCT1 }, width: [100, 110, 110, 110, 90] }),
            sheet('Costs', costRows, { fmt: { 0: DATE, 1: GBP0, 2: GBP0, 3: GBP0, 4: GBP0, 5: GBP0 }, width: [100, 100, 100, 120, 100, 100] })
        ]);

        // yearly_targets.xlsx: targets and actuals per region and quarter; attainment is a cross-sheet formula
        const actual = {};
        REGIONS.forEach((g) => { actual[g] = [0, 0, 0, 0]; });
        orders.forEach((o) => { actual[o.region][Math.floor(o.month / 3)] += o.units * o.price; });
        const tr = rng(99);
        const head = ['Region', 'Q1', 'Q2', 'Q3', 'Q4', 'Year'];
        const tRows = [head], aRows = [head], pRows = [head];
        REGIONS.forEach((g, i) => {
            const n = i + 2;
            const acts = actual[g].map((v) => Math.round(v / 100) * 100);
            const targ = acts.map((v) => Math.round(v * (0.9 + tr() * 0.25) / 1000) * 1000);
            tRows.push([g, ...targ, '=SUM(B' + n + ':E' + n + ')']);
            aRows.push([g, ...acts, '=SUM(B' + n + ':E' + n + ')']);
            pRows.push([g, ...['B', 'C', 'D', 'E', 'F'].map((c) => '=Actuals!' + c + n + '/Targets!' + c + n)]);
        });
        const tot = (label) => [label, ...['B', 'C', 'D', 'E', 'F'].map((c) => '=SUM(' + c + '2:' + c + '5)')];
        tRows.push(tot('Total')); aRows.push(tot('Total'));
        pRows.push(['Total', ...['B', 'C', 'D', 'E', 'F'].map((c) => '=Actuals!' + c + '6/Targets!' + c + '6')]);
        const targets = book([
            sheet('Targets', tRows, { fmt: { 1: GBP0, 2: GBP0, 3: GBP0, 4: GBP0, 5: GBP0 }, width: [100, 100, 100, 100, 100, 110], totalRow: true }),
            sheet('Actuals', aRows, { fmt: { 1: GBP0, 2: GBP0, 3: GBP0, 4: GBP0, 5: GBP0 }, width: [100, 100, 100, 100, 100, 110], totalRow: true }),
            sheet('Attainment', pRows, { fmt: { 1: PCT0, 2: PCT0, 3: PCT0, 4: PCT0, 5: PCT0 }, width: [100, 90, 90, 90, 90, 90], totalRow: true })
        ]);

        // ---- tree + store
        const files = {
            'smp-sales': sales, 'smp-customers': cust, 'smp-metrics': met, 'smp-revenue': revenue, 'smp-targets': targets
        };
        const dashNodes = (SEEDDASH || []).map((d, i) => {
            const id = 'smp-dash-' + (i + 1);
            files[id] = { kind: 'dashboard', v: 1, html: d.html, css: d.css, js: d.js, libs: d.libs.slice(), theme: 'dark' };
            return { id, name: d.name + '.dash', type: 'file' };
        });
        const node = {
            id: ROOT_ID, name: 'Sample project', type: 'folder', expanded: true,
            children: [
                {
                    id: 'smp-data', name: 'Data', type: 'folder', expanded: true,
                    children: [
                        { id: 'smp-sales', name: 'sales_2024.csv', type: 'file' },
                        { id: 'smp-customers', name: 'customers.csv', type: 'file' },
                        { id: 'smp-metrics', name: 'monthly_metrics.csv', type: 'file' },
                        { id: 'smp-revenue', name: 'revenue.xlsx', type: 'file' },
                        { id: 'smp-targets', name: 'yearly_targets.xlsx', type: 'file' }
                    ]
                },
                { id: 'smp-dashboards', name: 'Dashboards', type: 'folder', expanded: true, children: dashNodes },
                { id: 'smp-images', name: 'Images', type: 'folder', expanded: false, children: [] }
            ]
        };
        return { node, files, imagesId: 'smp-images', summary: { orders: orders.length, customers: customers.length, months: metrics.length } };
    }

    // ---- pictures of the project's images/ folder ------------------------------------------------------------------
    const MIME = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp', svg: 'image/svg+xml' };
    const blobToDataUrl = (blob) => new Promise((res, rej) => { const fr = new FileReader(); fr.onload = () => res(fr.result); fr.onerror = rej; fr.readAsDataURL(blob); });

    /**
     * http(s): images/manifest.json (["a.png", ...]) when present, otherwise img-1.png, img-2.png ... until one is missing.
     * file://: the browser cannot read pictures from disk, so `node tools/pack-images.js` writes images/images.js
     *          (window.KAM_SAMPLE_IMAGES = [{ name, dataUrl }]) which is loaded as a script.
     */
    async function loadImages(base) {
        base = base || 'images/';
        const out = [];
        const packed = () => (Array.isArray(window.KAM_SAMPLE_IMAGES) ? window.KAM_SAMPLE_IMAGES : []).filter((x) => x && x.name && /^data:image\//.test(x.dataUrl))
            .map((x) => ({ name: x.name, mime: x.dataUrl.slice(5, x.dataUrl.indexOf(';')), dataUrl: x.dataUrl }));
        if (location.protocol === 'file:') {
            await new Promise((res) => { const s = document.createElement('script'); s.src = base + 'images.js'; s.onload = res; s.onerror = res; document.head.appendChild(s); });
            return packed();
        }
        const grab = async (name) => {
            try {
                const resp = await fetch(base + encodeURI(name));
                if (!resp.ok) return null;
                const blob = await resp.blob();
                const ext = name.split('.').pop().toLowerCase();
                const mime = MIME[ext] || blob.type;
                if (!/^image\//.test(mime)) return null;
                return { name, mime, dataUrl: await blobToDataUrl(blob.type === mime ? blob : new Blob([blob], { type: mime })) };
            } catch (e) { return null; }
        };
        let names = null;
        try { const m = await fetch(base + 'manifest.json'); if (m.ok) { const j = await m.json(); if (Array.isArray(j)) names = j.filter((x) => typeof x === 'string'); } } catch (e) { /* no manifest */ }
        if (names) { for (const n of names) { const g = await grab(n); if (g) out.push(g); } }
        else {
            let exts = ['png', 'jpg', 'jpeg', 'webp', 'svg'];
            for (let i = 1; i <= IMG_MAX; i++) {
                let g = null;
                for (const ext of exts) { g = await grab('img-' + i + '.' + ext); if (g) { exts = [ext, ...exts.filter((x) => x !== ext)]; break; } }   // the extension that worked is tried first next time
                if (!g) break;
                out.push(g);
            }
        }
        return out.length ? out : packed();
    }

    return { ROOT_ID, build, loadImages, rng, _makeSales: makeSales };
});
