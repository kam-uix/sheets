// Growth metrics - time series from a CSV (KAM.range) and customer breakdowns from SQL (KAM.sql).
const [m, seg, country, plans] = await Promise.all([
  KAM.range('monthly_metrics.csv'),
  KAM.sql(`SELECT Segment, COUNT(*) AS customers, SUM(MRR) AS mrr
           FROM "customers.csv" WHERE Status = 'Active'
           GROUP BY Segment ORDER BY mrr DESC`),
  KAM.sql(`SELECT Country, COUNT(*) AS customers
           FROM "customers.csv" WHERE Status = 'Active'
           GROUP BY Country ORDER BY customers DESC LIMIT 6`),
  KAM.sql(`SELECT Plan, COUNT(*) AS customers
           FROM "customers.csv" WHERE Status = 'Active'
           GROUP BY Plan ORDER BY customers DESC`),
]);

const css = (v) => getComputedStyle(document.documentElement).getPropertyValue(v).trim();
const $ = (id) => document.getElementById(id);
const gbp = new Intl.NumberFormat('en-GB', {
    style: 'currency',
    currency: 'GBP',
    maximumFractionDigits: 0
});
const int = new Intl.NumberFormat('en-GB');
const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const label = (iso) => MON[Number(iso.slice(5, 7)) - 1] + " '" + iso.slice(2, 4);
const hasChart = typeof Chart !== 'undefined';
if (!hasChart) $('note').textContent = 'Chart.js could not be loaded (offline?) - numbers and lists still work, charts are skipped.';
else {
    Chart.defaults.color = css('--muted');
    Chart.defaults.font.family = 'Inter, system-ui, sans-serif';
    Chart.defaults.borderColor = css('--line');
}

const METRICS = [
    {
        key: 'Visitors',
        title: 'Visitors',
        fmt: (v) => int.format(v),
        color: '--accent',
        good: 1
    },
    {
        key: 'Signups',
        title: 'Sign-ups',
        fmt: (v) => int.format(v),
        color: '--green',
        good: 1
    },
    {
        key: 'Conversion',
        title: 'Conversion',
        fmt: (v) => (v * 100).toFixed(2) + '%',
        color: '--purple',
        good: 1
    },
    {
        key: 'MRR',
        title: 'MRR',
        fmt: (v) => gbp.format(v),
        color: '--orange',
        good: 1
    },
    {
        key: 'Churn',
        title: 'Churn',
        fmt: (v) => (v * 100).toFixed(1) + '%',
        color: '--red',
        good: -1
    },
    {
        key: 'NPS',
        title: 'NPS',
        fmt: (v) => String(Math.round(v)),
        color: '--cyan',
        good: 1
    },
];

let n = 24;
const sparks = [];
let cGrowth, cMrr;

function render() {
    const rows = m.slice(-n);
    const last = rows[rows.length - 1],
        first = rows[0];
    $('sub').textContent = `${label(first.Month)} – ${label(last.Month)} · ${rows.length} months`;

    sparks.splice(0).forEach((c) => c.destroy());
    $('kpis').innerHTML = METRICS.map((k, i) => {
        const a = Number(first[k.key]),
            b = Number(last[k.key]);
        const d = a ? b / a - 1 : null;
        const good = d == null ? null : d * k.good >= 0;
        const chip = d == null ? '' : `<span class="delta ${good ? 'up' : 'down'}">${d >= 0 ? '▲' : '▼'} ${Math.abs(d * 100).toFixed(1)}%</span>`;
        return `<div class="card kpi" style="--accent-c:var(${k.color})"><div class="label">${k.title}</div><div class="value">${k.fmt(b)}</div><div class="meta">${chip}<span>since ${label(first.Month)}</span></div><canvas class="spark" id="sp${i}" width="92" height="38"></canvas></div>`;
    }).join('');
    if (hasChart) METRICS.forEach((k, i) => {
        sparks.push(new Chart($('sp' + i), {
            type: 'line',
            data: {
                labels: rows.map((r) => r.Month),
                datasets: [{
                    data: rows.map((r) => Number(r[k.key])),
                    borderColor: css(k.color),
                    borderWidth: 2,
                    pointRadius: 0,
                    tension: .35,
                    fill: false
                }]
            },
            options: {
                responsive: false,
                animation: false,
                plugins: {
                    legend: {
                        display: false
                    },
                    tooltip: {
                        enabled: false
                    }
                },
                scales: {
                    x: {
                        display: false
                    },
                    y: {
                        display: false
                    }
                }
            },
        }));
    });

    if (!hasChart) return;
    const labels = rows.map((r) => label(r.Month));
    const g = {
        labels,
        datasets: [
            {
                type: 'bar',
                label: 'Visitors',
                data: rows.map((r) => r.Visitors),
                backgroundColor: css('--accent'),
                borderRadius: 5,
                maxBarThickness: 22,
                yAxisID: 'y',
                order: 2
            },
            {
                type: 'line',
                label: 'Sign-ups',
                data: rows.map((r) => r.Signups),
                borderColor: css('--green'),
                backgroundColor: css('--green'),
                tension: .35,
                pointRadius: 2.5,
                borderWidth: 2.5,
                yAxisID: 'y1',
                order: 1
            },
  ]
    };
    const mr = {
        labels,
        datasets: [{
            label: 'MRR',
            data: rows.map((r) => r.MRR),
            borderColor: css('--orange'),
            borderWidth: 2.5,
            tension: .35,
            pointRadius: 0,
            fill: true,
            backgroundColor: (ctx) => {
                const {
                    ctx: c,
                    chartArea: a
                } = ctx.chart;
                if (!a) return null;
                const gr = c.createLinearGradient(0, a.top, 0, a.bottom);
                gr.addColorStop(0, css('--orange') + '55');
                gr.addColorStop(1, css('--orange') + '00');
                return gr;
            }
        }]
    };
    if (cGrowth) {
        cGrowth.data = g;
        cGrowth.update();
        cMrr.data = mr;
        cMrr.update();
        return;
    }
    cGrowth = new Chart($('c-growth'), {
        data: g,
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
                }
            },
            scales: {
                x: {
                    grid: {
                        display: false
                    },
                    ticks: {
                        maxRotation: 0,
                        autoSkip: true,
                        maxTicksLimit: 9
                    }
                },
                y: {
                    border: {
                        display: false
                    },
                    ticks: {
                        callback: (v) => v / 1000 + 'k'
                    }
                },
                y1: {
                    position: 'right',
                    grid: {
                        display: false
                    },
                    border: {
                        display: false
                    }
                }
            }
        }
    });
    cMrr = new Chart($('c-mrr'), {
        type: 'line',
        data: mr,
        options: {
            maintainAspectRatio: false,
            interaction: {
                mode: 'index',
                intersect: false
            },
            plugins: {
                legend: {
                    display: false
                },
                tooltip: {
                    callbacks: {
                        label: (c) => ' ' + gbp.format(c.parsed.y)
                    }
                }
            },
            scales: {
                x: {
                    grid: {
                        display: false
                    },
                    ticks: {
                        maxRotation: 0,
                        autoSkip: true,
                        maxTicksLimit: 9
                    }
                },
                y: {
                    border: {
                        display: false
                    },
                    ticks: {
                        callback: (v) => '£' + v / 1000 + 'k'
                    }
                }
            }
        }
    });
}
render();
$('range').addEventListener('click', (e) => {
    const b = e.target.closest('[data-n]');
    if (!b) return;
    n = Number(b.dataset.n);
    $('range').querySelectorAll('.chip').forEach((c) => c.classList.toggle('on', c === b));
    render();
});

// customer breakdowns (SQL results)
const bars = (list, nameKey, valKey, fmt, color) => {
    const top = Math.max(...list.map((r) => r[valKey]), 1);
    return '<div class="rows">' + list.map((r) => `<div class="rowi"><div class="top2"><b>${r[nameKey]}</b><span>${fmt(r)}</span></div><div class="bar" style="--accent-c:var(${color})"><i style="width:${(r[valKey] / top * 100).toFixed(0)}%"></i></div></div>`).join('') + '</div>';
};
$('l-seg').innerHTML = bars(seg, 'Segment', 'mrr', (r) => gbp.format(r.mrr) + ' · ' + r.customers, '--accent');
$('l-country').innerHTML = bars(country, 'Country', 'customers', (r) => r.customers, '--green');
if (hasChart) {
    new Chart($('c-plan'), {
        type: 'doughnut',
        data: {
            labels: plans.map((p) => p.Plan),
            datasets: [{
                data: plans.map((p) => p.customers),
                backgroundColor: [css('--accent'), css('--green'), css('--orange'), css('--purple')],
                borderColor: css('--panel'),
                borderWidth: 3,
                hoverOffset: 6
            }]
        },
        options: {
            maintainAspectRatio: false,
            cutout: '66%',
            plugins: {
                legend: {
                    position: 'right',
                    labels: {
                        usePointStyle: true,
                        boxWidth: 8,
                        padding: 12
                    }
                }
            }
        }
    });
}