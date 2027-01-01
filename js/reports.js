/* Reports: revenue, payment status, customer growth, charts, CSV export */
let incomeChart, growthChart, RANGE = [], MONTHS = [], CUST_DATES = [], FIXED = { month: 0, year: 0 };

function monthsBetween(from, to) {
  const out = []; let [y, m] = from.split('-').map(Number); const [ty, tm] = to.split('-').map(Number);
  while (y < ty || (y === ty && m <= tm)) { out.push(`${y}-${pad(m)}-01`); if (++m > 12) { m = 1; y++; } }
  return out;
}
const monthEnd = m => { const [y, mo] = m.split('-').map(Number); return `${y}-${pad(mo)}-${pad(new Date(y, mo, 0).getDate())}`; };
const sum = a => a.reduce((s, p) => s + Number(p.amount), 0);

function readRange() {
  const f = $('#from').value, t = $('#to').value;
  if (!f || !t) throw new Error('Choose a start month and an end month.');
  if (f > t) throw new Error('The start month must not be after the end month.');
  const months = monthsBetween(f + '-01', t + '-01');
  if (months.length > 60) throw new Error('Choose a range of 60 months or less.');
  return months;
}
const fetchRange = months => fetchAll(() => db.from('payments').select('*, customers!payments_customer_id_fkey(customer_code,full_name)')
  .gte('payment_month', months[0]).lte('payment_month', months[months.length - 1]).order('payment_month').order('id'));

async function loadReports() {
  const pkParts = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Karachi', year: 'numeric', month: '2-digit' }).formatToParts(new Date());
  const pk = Object.fromEntries(pkParts.map(p => [p.type, p.value]));
  const pkYear = Number(pk.year), pkMonth = Number(pk.month);
  const cur = `${pk.year}-${pk.month}-01`;
  $('#from').value = `${pkYear}-01`; $('#to').value = cur.slice(0, 7);
  const [yearPaid, custs] = await Promise.all([
    fetchAll(() => db.from('payments').select('amount,payment_month').eq('status', 'Paid').gte('payment_month', `${pkYear}-01-01`).order('id')),
    fetchAll(() => db.from('customers').select('installation_date').order('id'))
  ]);
  FIXED = { month: sum(yearPaid.filter(p => p.payment_month === cur)), year: sum(yearPaid) };
  CUST_DATES = custs.map(c => c.installation_date);
  MONTHS = readRange();
  RANGE = await fetchRange(MONTHS);
  renderReports();
}

function renderReports() {
  const by = s => RANGE.filter(p => p.status === s);
  const paid = by('Paid'), pend = by('Pending'), over = by('Overdue');
  const start = MONTHS[0], end = monthEnd(MONTHS[MONTHS.length - 1]);
  const base = CUST_DATES.filter(d => d < start).length, added = CUST_DATES.filter(d => d >= start && d <= end).length;
  const stat = (icon, label, val, sub = '', cls = '') => `<div class="stat ${cls}"><div class="stat-ico"><i data-lucide="${icon}"></i></div><div><p class="stat-label">${label}</p><p class="stat-val">${val}${sub ? `<small>${sub}</small>` : ''}</p></div></div>`;
  $('#stats').innerHTML = stat('banknote', 'Revenue this month', money(FIXED.month), 'Paid, current month', 'accent')
    + stat('calendar', 'Revenue this year', money(FIXED.year), 'Paid, current year', 'accent')
    + stat('circle-check', 'Paid payments', money(sum(paid)), `${paid.length} in range`)
    + stat('clock', 'Pending payments', money(sum(pend)), `${pend.length} in range`)
    + stat('triangle-alert', 'Overdue payments', money(sum(over)), `${over.length} in range`)
    + stat('user-plus', 'New customers', added, 'Installed in range')
    + stat('trending-up', 'Customer growth', base ? `${Math.round(added / base * 100)}%` : '—', base ? `${added} added to ${base} existing` : 'No customers before range')
    + stat('users', 'Customers at end of range', base + added);
  if (window.Chart) {
    Chart.defaults.color = '#8f9cc6'; Chart.defaults.font.family = 'Manrope, sans-serif';
    const labels = MONTHS.map(fmtMonth), grid = { color: '#1a2757' };
    incomeChart && incomeChart.destroy(); growthChart && growthChart.destroy();
    incomeChart = new Chart($('#incomeChart'), { type: 'bar',
      data: { labels, datasets: [
        { label: 'Paid', data: MONTHS.map(m => sum(paid.filter(p => p.payment_month === m))), backgroundColor: '#3b82f6', borderRadius: 4 },
        { label: 'Pending and overdue', data: MONTHS.map(m => sum(RANGE.filter(p => p.status !== 'Paid' && p.payment_month === m))), backgroundColor: '#f59e0b', borderRadius: 4 }] },
      options: { maintainAspectRatio: false, scales: { x: { stacked: true, grid: { display: false } }, y: { stacked: true, beginAtZero: true, grid } } } });
    growthChart = new Chart($('#growthChart'), { type: 'line',
      data: { labels, datasets: [{ label: 'Customers', data: MONTHS.map(m => CUST_DATES.filter(d => d <= monthEnd(m)).length), borderColor: '#38bdf8', backgroundColor: 'rgba(56,189,248,.15)', fill: true, tension: .3 }] },
      options: { maintainAspectRatio: false, plugins: { legend: { display: false } }, scales: { x: { grid: { display: false } }, y: { beginAtZero: true, grid, ticks: { precision: 0 } } } } });
  }
  icons();
}

$('#apply').addEventListener('click', async () => {
  const r = await run(async () => { const m = readRange(); const data = await fetchRange(m); MONTHS = m; RANGE = data; });
  if (r.ok) renderReports();
});
$('#expPay').addEventListener('click', () => {
  if (!RANGE.length) return toast('There are no payments in this range to export.', 'error');
  downloadCSV(`payments_${MONTHS[0].slice(0, 7)}_to_${MONTHS[MONTHS.length - 1].slice(0, 7)}.csv`,
    [['Payment ID', 'Customer ID', 'Customer', 'Amount (PKR)', 'Payment date', 'Billing month', 'Method', 'Status', 'Reference']]
      .concat(RANGE.map(p => [p.payment_code, p.customers ? p.customers.customer_code : '', p.customers ? p.customers.full_name : '', p.amount, p.payment_date, p.payment_month.slice(0, 7), p.payment_method, p.status, p.transaction_ref || ''])));
});
$('#expSum').addEventListener('click', () => {
  if (!MONTHS.length) return;
  downloadCSV(`summary_${MONTHS[0].slice(0, 7)}_to_${MONTHS[MONTHS.length - 1].slice(0, 7)}.csv`,
    [['Month', 'Paid (PKR)', 'Pending (PKR)', 'Overdue (PKR)', 'Paid count', 'Pending count', 'Overdue count', 'New customers', 'Total customers']]
      .concat(MONTHS.map(m => {
        const rows = RANGE.filter(p => p.payment_month === m), g = s => rows.filter(p => p.status === s);
        return [m.slice(0, 7), sum(g('Paid')), sum(g('Pending')), sum(g('Overdue')), g('Paid').length, g('Pending').length, g('Overdue').length,
          CUST_DATES.filter(d => d >= m && d <= monthEnd(m)).length, CUST_DATES.filter(d => d <= monthEnd(m)).length];
      })));
});
bootPage('reports.html', 'Reports', loadReports);
