/* =====================================================================
 *  KAM Sheets - starter templates for new dashboards (window.KSDashTemplates)
 *  Every template reads from DATA_REF and falls back to demo rows, so it works before any data exists.
 * ===================================================================== */
(function (root, factory) {
    if (typeof module === 'object' && module.exports) module.exports = factory();
    else root.KSDashTemplates = factory();
})(typeof self !== 'undefined' ? self : this, function () {
    'use strict';

    const DEMO = `const DEMO = [
  { Region: 'North', Month: 'Jan', Amount: 1200 }, { Region: 'North', Month: 'Feb', Amount: 1350 },
  { Region: 'South', Month: 'Jan', Amount: 900 },  { Region: 'South', Month: 'Feb', Amount: 1100 },
  { Region: 'East',  Month: 'Jan', Amount: 700 },  { Region: 'East',  Month: 'Feb', Amount: 640 },
  { Region: 'West',  Month: 'Jan', Amount: 1500 }, { Region: 'West',  Month: 'Feb', Amount: 1720 }
];`;

    const LOAD = `
const DATA_REF = 'sales.csv!A1:C500';   // <- your file: 'file.csv', 'Folder/book.xlsx#Sheet2!A1:D50', 'book.xlsx!MyTable'
${DEMO}

async function load() {
  try { return await KAM.range(DATA_REF); }
  catch (e) { document.getElementById('note').textContent = 'Demo data - ' + e.message; return DEMO; }
}
const rows = await load();`;

    const CARD_CSS = `h1 { margin: 0 0 4px; font-size: 22px; font-weight: 650; }
.muted, #note { color: var(--muted); font-size: 13px; }
.card { background: var(--panel); border: 1px solid var(--line); border-radius: 12px; padding: 16px 18px; }
.card h2 { margin: 0 0 12px; font-size: 13px; font-weight: 600; color: var(--muted); text-transform: uppercase; letter-spacing: .04em; }`;

    const list = [
        {
            id: 'blank', name: 'Blank', desc: 'Empty page that lists your files.',
            html: `<h1>My dashboard</h1>
<p class="muted">Edit the HTML, CSS and JS tabs, then press Run.</p>
<pre id="out">Loading...</pre>`,
            css: `h1 { margin: 0 0 4px; font-size: 22px; }
.muted { color: var(--muted); }
pre { background: var(--panel); border: 1px solid var(--line); border-radius: 8px; padding: 12px; overflow: auto; }`,
            js: `// KAM.range('file!A1:D200', { limit: 10 })   rows of a range, as objects
// KAM.sql('SELECT ... FROM "file.csv"')       query your files with SQL
// KAM.image('logo.png')                       data URL of a picture
// KAM.list()                                  what is in the workspace

const files = await KAM.list();
document.getElementById('out').textContent =
  files.map(f => f.path + '   (' + (f.format || f.type) + ')').join('\\n') || 'No files yet - import some.';`,
            libs: ['chart.js']
        },
        {
            id: 'kpi', name: 'KPI cards', desc: 'Total, average and row count.',
            html: `<h1>Sales overview</h1>
<p id="note"></p>
<div class="kpis">
  <div class="card"><h2>Total</h2><div class="num" id="total">-</div></div>
  <div class="card"><h2>Average</h2><div class="num" id="avg">-</div></div>
  <div class="card"><h2>Rows</h2><div class="num" id="count">-</div></div>
</div>`,
            css: `${CARD_CSS}
.kpis { display: grid; grid-template-columns: repeat(auto-fit, minmax(180px, 1fr)); gap: 14px; margin-top: 16px; }
.num { font-size: 34px; font-weight: 650; letter-spacing: -.02em; }`,
            js: `${LOAD}

const amounts = rows.map(r => Number(r.Amount)).filter(Number.isFinite);
const total = amounts.reduce((a, b) => a + b, 0);
const fmt = new Intl.NumberFormat();
const show = (id, v) => { document.getElementById(id).textContent = v; };
show('total', fmt.format(total));
show('avg', fmt.format(Math.round(total / (amounts.length || 1))));
show('count', fmt.format(rows.length));`,
            libs: []
        },
        {
            id: 'bar', name: 'Bar chart', desc: 'Chart.js bars grouped by a column.',
            html: `<h1>Amount by region</h1>
<p id="note"></p>
<div class="card chart"><canvas id="chart"></canvas></div>`,
            css: `${CARD_CSS}
.chart { margin-top: 16px; height: 360px; }`,
            js: `${LOAD}

const totals = new Map();
for (const r of rows) totals.set(r.Region, (totals.get(r.Region) || 0) + (Number(r.Amount) || 0));

if (typeof Chart === 'undefined') {
  document.getElementById('note').textContent = 'Chart.js could not be loaded - check the Libraries menu and your connection.';
} else {
  Chart.defaults.color = '#8b93a1';
  new Chart(document.getElementById('chart'), {
    type: 'bar',
    data: { labels: [...totals.keys()], datasets: [{ label: 'Amount', data: [...totals.values()], backgroundColor: '#4d8df6', borderRadius: 6 }] },
    options: {
      maintainAspectRatio: false,
      plugins: { legend: { display: false } },
      scales: { x: { grid: { display: false } }, y: { grid: { color: '#262a31' } } }
    }
  });
}`,
            libs: ['chart.js']
        },
        {
            id: 'table', name: 'Table', desc: 'First rows of a range.',
            html: `<h1>Data</h1>
<p id="note"></p>
<div class="card"><table id="t"></table></div>`,
            css: `${CARD_CSS}
.card { margin-top: 16px; overflow: auto; }
table { border-collapse: collapse; width: 100%; font-size: 13px; }
th, td { text-align: left; padding: 8px 12px; border-bottom: 1px solid var(--line); white-space: nowrap; }
th { color: var(--muted); font-weight: 600; }
td.n, th.n { text-align: right; font-variant-numeric: tabular-nums; }`,
            js: `const DATA_REF = 'sales.csv!A1:C500';   // <- your file
${DEMO}

let rows;
try { rows = await KAM.range(DATA_REF, { limit: 10 }); }          // the first 10 rows
catch (e) { document.getElementById('note').textContent = 'Demo data - ' + e.message; rows = DEMO; rows.columns = Object.keys(DEMO[0]); }

const cols = rows.columns;
const isNum = (c) => rows.every(r => r[c] === null || typeof r[c] === 'number');
const cell = (tag, text, cls) => { const el = document.createElement(tag); el.textContent = text ?? ''; if (cls) el.className = cls; return el; };
const table = document.getElementById('t');
const head = table.createTHead().insertRow();
cols.forEach(c => head.append(cell('th', c, isNum(c) ? 'n' : '')));
const body = table.createTBody();
for (const r of rows) { const tr = body.insertRow(); cols.forEach(c => tr.append(cell('td', r[c], isNum(c) ? 'n' : ''))); }`,
            libs: []
        },
        {
            id: 'gallery', name: 'Picture gallery', desc: 'Shows the pictures you imported.',
            html: `<h1>Pictures</h1>
<p id="note" class="muted"></p>
<div id="grid" class="grid"></div>`,
            css: `h1 { margin: 0 0 4px; font-size: 22px; }
.muted { color: var(--muted); font-size: 13px; }
.grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(200px, 1fr)); gap: 14px; margin-top: 16px; }
figure { margin: 0; background: var(--panel); border: 1px solid var(--line); border-radius: 12px; overflow: hidden; }
img { display: block; width: 100%; height: 160px; object-fit: contain; background: #0f1013; }
figcaption { padding: 8px 12px; font-size: 12px; color: var(--muted); }`,
            js: `const pics = (await KAM.list()).filter(f => f.type === 'image');
document.getElementById('note').textContent = pics.length ? pics.length + ' pictures' : 'No pictures yet - import PNG, JPG, SVG or WEBP files.';
for (const p of pics) {
  const fig = document.createElement('figure');
  const img = document.createElement('img');
  img.src = await KAM.image(p.path);          // <img data-kam-src="logo.png"> works too
  img.alt = p.name;
  const cap = document.createElement('figcaption');
  cap.textContent = p.path;
  fig.append(img, cap);
  document.getElementById('grid').append(fig);
}`,
            libs: []
        }
    ];

    const byId = (id) => {
        const t = list.find((x) => x.id === id) || list[0];
        return { html: t.html, css: t.css, js: t.js, libs: t.libs.slice() };
    };

    return { list, byId };
});
