// Revenue & costs - two XLSX workbooks, several sheets each. Profit / margin / attainment are formulas in the sheets.
const [rev, costs, att, actuals] = await Promise.all([
  KAM.range('revenue.xlsx'), // first sheet (Revenue)
  KAM.range('revenue.xlsx#Costs'),
  KAM.range('yearly_targets.xlsx#Attainment'),
  KAM.range('yearly_targets.xlsx#Actuals'),
]);

const css = (v) => getComputedStyle(document.documentElement).getPropertyValue(v).trim();
const gbp = new Intl.NumberFormat('en-GB', {
    style: 'currency',
    currency: 'GBP',
    maximumFractionDigits: 0
});
const gbpK = (n) => (Math.abs(n) >= 1000 ? '£' + (n / 1000).toFixed(Math.abs(n) >= 100000 ? 0 : 1) + 'k' : '£' + Math.round(n));
const $ = (id) => document.getElementById(id);
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const hasChart = typeof Chart !== 'undefined';
if (!hasChart) $('note').textContent = 'Chart.js could not be loaded (offline?) - tables and numbers still work, charts are skipped.';
else {
    Chart.defaults.color = css('--muted');
    Chart.defaults.font.family = 'Inter, system-ui, sans-serif';
    Chart.defaults.borderColor = css('--line');
}

const sum = (a) => a.reduce((x, y) => x + (Number(y) || 0), 0);
const R = rev.map((r) => Number(r.Revenue)),
    C = rev.map((r) => Number(r.Costs)),
    P = rev.map((r) => Number(r.Profit));
const revenue = sum(R),
    cost = sum(C),
    profit = sum(P);
const best = P.indexOf(Math.max(...P));
const h2 = (a) => [sum(a.slice(0, 6)), sum(a.slice(6))];

$('sub').textContent = `${rev.length} months · ${String(rev[0].Month).slice(0, 7)} to ${String(rev[rev.length - 1].Month).slice(0, 7)}`;
const delta = (a, b) => (b ? a / b - 1 : null);
const kpi = (label, value, d, note, chipText) => {
    const chip = d == null ? '' : `<span class="delta ${d >= 0 ? 'up' : 'down'}">${d >= 0 ? '▲' : '▼'} ${chipText || Math.abs(d * 100).toFixed(1) + '%'}</span>`;
    return `<div class="card kpi"><div class="label">${label}</div><div class="value">${value}</div><div class="meta">${chip}<span>${note}</span></div></div>`;
};
const [r1, r2] = h2(R), [c1, c2] = h2(C), [p1, p2] = h2(P);
$('kpis').innerHTML =
    kpi('Revenue', gbp.format(revenue), delta(r2, r1), 'H2 vs H1') +
    kpi('Costs', gbp.format(cost), delta(c2, c1), 'H2 vs H1') +
    kpi('Profit', gbp.format(profit), p2 - p1, 'H2 vs H1', gbpK(Math.abs(p2 - p1))) +
    kpi('Margin', (profit / revenue * 100).toFixed(1) + '%', null, `best month: ${MONTHS[best]} (${gbpK(P[best])})`);

let main;

function drawMain(view) {
    if (!hasChart) return;
    const labels = view === 'month' ? MONTHS : ['Q1', 'Q2', 'Q3', 'Q4'];
    const q = (a) => [0, 1, 2, 3].map((i) => sum(a.slice(i * 3, i * 3 + 3)));
    const rr = view === 'month' ? R : q(R),
        cc = view === 'month' ? C : q(C),
        pp = view === 'month' ? P : q(P);
    const cfg = {
        data: {
            labels,
            datasets: [
                {
                    type: 'bar',
                    label: 'Revenue',
                    data: rr,
                    backgroundColor: css('--accent'),
                    borderRadius: 6,
                    maxBarThickness: 30,
                    order: 2
                },
                {
                    type: 'bar',
                    label: 'Costs',
                    data: cc,
                    backgroundColor: css('--orange'),
                    borderRadius: 6,
                    maxBarThickness: 30,
                    order: 2
                },
                {
                    type: 'line',
                    label: 'Profit',
                    data: pp,
                    borderColor: css('--green'),
                    backgroundColor: css('--green'),
                    tension: .35,
                    pointRadius: 3,
                    borderWidth: 2.5,
                    order: 1
                },
      ],
        },
        options: {
            maintainAspectRatio: false,
            interaction: {
                mode: 'index',
                intersect: false
            },
            plugins: {
                legend: {
                    position: 'bottom',
                    labels: {
                        usePointStyle: true,
                        boxWidth: 8,
                        padding: 16,
                        sort: (a, b) => a.datasetIndex - b.datasetIndex
                    }
                },
                tooltip: {
                    callbacks: {
                        label: (c) => ' ' + c.dataset.label + ': ' + gbp.format(c.parsed.y)
                    }
                }
            },
            scales: {
                x: {
                    grid: {
                        display: false
                    }
                },
                y: {
                    ticks: {
                        callback: (v) => gbpK(v)
                    },
                    border: {
                        display: false
                    }
                }
            },
        },
    };
    if (main) {
        main.data = cfg.data;
        main.update();
    } else main = new Chart($('c-main'), cfg);
}
drawMain('month');
$('view').addEventListener('click', (e) => {
    const b = e.target.closest('[data-v]');
    if (!b) return;
    $('view').querySelectorAll('.chip').forEach((c) => c.classList.toggle('on', c === b));
    drawMain(b.dataset.v);
});

// cost breakdown for the year
const cats = ['Payroll', 'Marketing', 'Infrastructure', 'Other'];
const totals = cats.map((c) => sum(costs.map((r) => r[c])));
if (hasChart) {
    new Chart($('c-costs'), {
        type: 'doughnut',
        data: {
            labels: cats,
            datasets: [{
                data: totals,
                backgroundColor: [css('--accent'), css('--purple'), css('--cyan'), css('--amber')],
                borderColor: css('--panel'),
                borderWidth: 3,
                hoverOffset: 6
            }]
        },
        options: {
            maintainAspectRatio: false,
            cutout: '68%',
            plugins: {
                legend: {
                    position: 'bottom',
                    labels: {
                        usePointStyle: true,
                        boxWidth: 8,
                        padding: 16
                    }
                },
                tooltip: {
                    callbacks: {
                        label: (c) => ' ' + c.label + ': ' + gbp.format(c.parsed)
                    }
                }
            }
        },
    });
}

// target attainment (the sheet divides Actuals by Targets)
const qs = ['Q1', 'Q2', 'Q3', 'Q4'];
const cls = (v) => (v >= 1 ? 'ok' : v >= 0.92 ? 'mid' : 'low');
const pct = (v) => (v * 100).toFixed(0) + '%';
$('t-att').innerHTML = '<thead><tr><th>Region</th>' + qs.map((q) => `<th class="c">${q}</th>`).join('') + '<th class="c">Year</th><th class="n">Actual</th></tr></thead><tbody>' +
    att.map((r, i) => {
        const isTotal = String(r.Region).toLowerCase() === 'total';
        const actual = actuals[i] ? Number(actuals[i].Year) : 0;
        return `<tr class="${isTotal ? 'total' : ''}"><td class="name">${r.Region}</td>` + qs.map((q) => `<td class="cell"><span class="${cls(r[q])}">${pct(r[q])}</span></td>`).join('') +
            `<td class="cell"><span class="${cls(r.Year)}">${pct(r.Year)}</span></td><td class="n">${gbp.format(actual)}</td></tr>`;
    }).join('') + '</tbody>';