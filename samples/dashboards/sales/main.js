// Sales overview - one request for the orders, everything else is calculated in the page.
const rows = await KAM.range('sales_2024.csv', {
    limit: 5000
});

const css = (v) => getComputedStyle(document.documentElement).getPropertyValue(v).trim();
const gbp = new Intl.NumberFormat('en-GB', {
    style: 'currency',
    currency: 'GBP',
    maximumFractionDigits: 0
});
const gbpK = (n) => (Math.abs(n) >= 1000 ? '£' + (n / 1000).toFixed(n >= 100000 ? 0 : 1) + 'k' : '£' + Math.round(n));
const int = new Intl.NumberFormat('en-GB');
const $ = (id) => document.getElementById(id);
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const PALETTE = [css('--accent'), css('--green'), css('--orange'), css('--purple'), css('--pink'), css('--amber')];

if (!rows.length) {
    $('sub').textContent = 'sales_2024.csv has no rows.';
} else {
    const regions = ['All', ...new Set(rows.map((r) => r.Region))].sort((a, b) => (a === 'All' ? -1 : b === 'All' ? 1 : a.localeCompare(b)));
    let region = 'All';
    const hasChart = typeof Chart !== 'undefined';
    if (!hasChart) $('note').textContent = 'Chart.js could not be loaded (offline?) - the numbers still work, the charts are skipped.';
    else {
        Chart.defaults.color = css('--muted');
        Chart.defaults.font.family = 'Inter, system-ui, sans-serif';
        Chart.defaults.borderColor = css('--line');
    }

    const sum = (list, f) => list.reduce((a, r) => a + (Number(f(r)) || 0), 0);
    const group = (list, key, val) => {
        const m = new Map();
        for (const r of list) m.set(r[key], (m.get(r[key]) || 0) + (Number(val(r)) || 0));
        return m;
    };

    function kpi(label, value, delta, note) {
        const d = delta == null ? '' : `<span class="delta ${delta >= 0 ? 'up' : 'down'}">${delta >= 0 ? '▲' : '▼'} ${Math.abs(delta * 100).toFixed(1)}%</span>`;
        return `<div class="card kpi"><div class="label">${label}</div><div class="value">${value}</div><div class="meta">${d}<span>${note}</span></div></div>`;
    }

    const charts = {};
    const mk = (id, cfg) => {
        if (!hasChart) return;
        if (charts[id]) {
            charts[id].data = cfg.data;
            charts[id].update();
        } else charts[id] = new Chart($(id), cfg);
    };

    function render() {
        const list = region === 'All' ? rows : rows.filter((r) => r.Region === region);
        const rev = (r) => r.Revenue;
        const total = sum(list, rev),
            orders = list.length,
            units = sum(list, (r) => r.Units);

        // month by month (the date column arrives as an ISO string: 2024-03-14)
        const byMonth = Array(12).fill(0),
            ordersByMonth = Array(12).fill(0);
        for (const r of list) {
            const m = Number(String(r.Date).slice(5, 7)) - 1;
            byMonth[m] += Number(r.Revenue) || 0;
            ordersByMonth[m]++;
        }
        const last = byMonth.reduce((a, v, i) => (v > 0 ? i : a), 0);
        const delta = last > 0 && byMonth[last - 1] > 0 ? byMonth[last] / byMonth[last - 1] - 1 : null;
        const aovLast = ordersByMonth[last] ? byMonth[last] / ordersByMonth[last] : 0,
            aovPrev = last > 0 && ordersByMonth[last - 1] ? byMonth[last - 1] / ordersByMonth[last - 1] : 0;

        $('sub').textContent = `${int.format(orders)} orders · ${region === 'All' ? 'all regions' : region} · January – December 2024`;
        $('kpis').innerHTML =
            kpi('Revenue', gbp.format(total), delta, `${MONTHS[last]} vs ${MONTHS[Math.max(last - 1, 0)]}`) +
            kpi('Orders', int.format(orders), ordersByMonth[last - 1] ? ordersByMonth[last] / ordersByMonth[last - 1] - 1 : null, `${int.format(ordersByMonth[last])} in ${MONTHS[last]}`) +
            kpi('Average order', gbp.format(orders ? total / orders : 0), aovPrev ? aovLast / aovPrev - 1 : null, 'per order') +
            kpi('Units sold', int.format(units), null, `${(units / Math.max(orders, 1)).toFixed(1)} per order`);

        mk('c-month', {
            type: 'bar',
            data: {
                labels: MONTHS,
                datasets: [{
                    label: 'Revenue',
                    data: byMonth.map(Math.round),
                    backgroundColor: css('--accent'),
                    borderRadius: 6,
                    maxBarThickness: 34
                }]
            },
            options: {
                maintainAspectRatio: false,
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
                }
            }
        });

        const cats = [...group(list, 'Category', rev)].sort((a, b) => b[1] - a[1]);
        mk('c-cat', {
            type: 'doughnut',
            data: {
                labels: cats.map((c) => c[0]),
                datasets: [{
                    data: cats.map((c) => Math.round(c[1])),
                    backgroundColor: PALETTE,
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
            }
        });

        const ch = [...group(list, 'Channel', rev)].sort((a, b) => b[1] - a[1]);
        mk('c-channel', {
            type: 'bar',
            data: {
                labels: ch.map((c) => c[0]),
                datasets: [{
                    data: ch.map((c) => Math.round(c[1])),
                    backgroundColor: [css('--green'), css('--orange'), css('--purple')],
                    borderRadius: 6,
                    maxBarThickness: 26
                }]
            },
            options: {
                indexAxis: 'y',
                maintainAspectRatio: false,
                plugins: {
                    legend: {
                        display: false
                    },
                    tooltip: {
                        callbacks: {
                            label: (c) => ' ' + gbp.format(c.parsed.x)
                        }
                    }
                },
                scales: {
                    x: {
                        ticks: {
                            callback: (v) => gbpK(v)
                        },
                        border: {
                            display: false
                        }
                    },
                    y: {
                        grid: {
                            display: false
                        }
                    }
                }
            }
        });

        const prods = [...group(list, 'Product', rev)].sort((a, b) => b[1] - a[1]).slice(0, 6);
        const catOf = new Map(rows.map((r) => [r.Product, r.Category]));
        const top = prods.length ? prods[0][1] : 1;
        $('t-products').innerHTML = '<thead><tr><th></th><th>Product</th><th>Category</th><th class="n">Revenue</th><th></th></tr></thead><tbody>' +
            prods.map(([p, v], i) => `<tr><td class="rank">${i + 1}</td><td class="name">${p}</td><td>${catOf.get(p) || ''}</td><td class="n">${gbp.format(v)}</td><td class="bar-cell"><div class="bar"><i style="width:${(v / top * 100).toFixed(0)}%"></i></div></td></tr>`).join('') + '</tbody>';
    }

    $('regions').innerHTML = regions.map((r) => `<button class="chip${r === region ? ' on' : ''}" data-r="${r}">${r}</button>`).join('');
    $('regions').addEventListener('click', (e) => {
        const b = e.target.closest('[data-r]');
        if (!b) return;
        region = b.dataset.r;
        $('regions').querySelectorAll('.chip').forEach((c) => c.classList.toggle('on', c === b));
        render();
    });
    render();
}