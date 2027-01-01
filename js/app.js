/* Shared helpers, app shell and the dashboard */
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const money = n => 'Rs. ' + Number(n || 0).toLocaleString('en-PK', { maximumFractionDigits: 0 });
const pad = n => String(n).padStart(2, '0');
const todayStr = () => { const d = new Date(); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };
const monthStr = (d = new Date()) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-01`;
const fmtDate = d => d ? new Date(String(d).length === 10 ? d + 'T00:00:00' : d).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' }) : '—';
const fmtMonth = d => d ? new Date(d + 'T00:00:00').toLocaleDateString('en-GB', { month: 'short', year: 'numeric' }) : '—';
const icons = () => { if (window.lucide) lucide.createIcons(); };
const debounce = (fn, ms = 200) => { let t; return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); }; };
const BADGES = { Active: 'green', Paid: 'green', Inactive: 'gray', Pending: 'amber', Overdue: 'red' };
const badge = s => `<span class="badge ${BADGES[s] || 'gray'}">${esc(s)}</span>`;

/* Notifications and loading indicator */
function toast(msg, type = 'success') {
  let box = $('#toasts');
  if (!box) { box = document.createElement('div'); box.id = 'toasts'; box.setAttribute('role', 'status'); document.body.appendChild(box); }
  const t = document.createElement('div');
  t.className = 'toast ' + type; t.textContent = msg; box.appendChild(t);
  setTimeout(() => t.remove(), 4500);
}
let _loads = 0;
function loading(on) {
  _loads = Math.max(0, _loads + (on ? 1 : -1));
  let el = $('#loader');
  if (!el) { el = document.createElement('div'); el.id = 'loader'; el.innerHTML = '<div class="spinner" aria-label="Loading"></div>'; document.body.appendChild(el); }
  el.classList.toggle('show', _loads > 0);
}
function errMsg(e) {
  const m = (e && e.message) || String(e);
  if (/failed to fetch|networkerror|network request|load failed/i.test(m)) return 'Network error. Check your internet connection and try again.';
  if (e && e.code === '23505') return 'This record already exists.';
  if (e && e.code === '23503') return 'This record is linked to other data and cannot be removed.';
  if (e && (e.code === '42501' || /row-level security/i.test(m))) return 'Permission denied. Sign in with an admin account.';
  return m;
}
// Runs an async job with the loader and toasts. Returns { ok, data }.
async function run(fn, okMsg) {
  loading(true);
  try {
    const data = await fn();
    if (okMsg) toast(okMsg);
    return { ok: true, data };
  } catch (e) {
    console.error(e); toast(errMsg(e), 'error');
    return { ok: false };
  } finally { loading(false); }
}

/* Data helpers */
async function must(query) { const { data, error } = await query; if (error) throw error; return data; }
// Reads every row, 1000 at a time. `build` must return a fresh, ordered query each call.
async function fetchAll(build) {
  const size = 1000; let out = [], from = 0;
  for (;;) {
    const { data, error } = await build().range(from, from + size - 1);
    if (error) throw error;
    out = out.concat(data);
    if (data.length < size) return out;
    from += size;
  }
}
function downloadCSV(name, rows) {
  const cell = v => { v = String(v ?? ''); if (/^[=+@]/.test(v)) v = "'" + v; return /[",\n]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v; };
  const csv = '\ufeff' + rows.map(r => r.map(cell).join(',')).join('\r\n');
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
  a.download = name; document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}
let _settings = null;
let _settingsTenantId = undefined;
async function getSettings() {
  if (_settings && _settingsTenantId !== undefined) return _settings;
  const { data: { user } } = await db.auth.getUser();
  let tenantId = null;
  if (user) {
    const { data: profile, error: profileError } = await db.from('profiles')
      .select('organization_id').eq('id', user.id).maybeSingle();
    if (profileError) {
      // Keep the existing single-ISP site working until Phase 1 adds this column.
      if (!/organization_id|column.*does not exist/i.test(profileError.message || '')) throw profileError;
    } else {
      tenantId = profile && profile.organization_id ? profile.organization_id : null;
    }
  }
  let query = db.from('business_settings').select('*');
  query = tenantId ? query.eq('tenant_id', tenantId) : query.eq('id', 1);
  const { data, error } = await query.maybeSingle();
  if (error) throw error;
  _settingsTenantId = tenantId;
  _settings = data || { business_name: 'My ISP', currency: 'PKR' };
  return _settings;
}
// Finds or creates the invoice for a customer and billing month ('YYYY-MM-01'). Returns the invoice id.
async function ensureInvoice(customerId, month) {
  const [existing, c, p] = await Promise.all([
    must(db.from('invoices').select('id,payment_id,amount,status').eq('customer_id', customerId).eq('billing_month', month).maybeSingle()),
    must(db.from('customers').select('id,monthly_fee,plans!customers_plan_id_fkey(name,download_mbps,upload_mbps)').eq('id', customerId).single()),
    must(db.from('payments').select('id,amount,status').eq('customer_id', customerId).eq('payment_month', month).maybeSingle())
  ]);
  if (existing) {
    // Keep an existing invoice aligned when its matching payment is later recorded or edited.
    if (p && (existing.payment_id !== p.id || Number(existing.amount) !== Number(p.amount) || existing.status !== p.status)) {
      await must(db.from('invoices').update({ payment_id: p.id, amount: p.amount, status: p.status }).eq('id', existing.id).select('id').single());
    }
    return existing.id;
  }
  return (await must(db.from('invoices').insert({
    customer_id: customerId, payment_id: p ? p.id : null, billing_month: month,
    plan_name: c.plans ? c.plans.name : 'Custom plan',
    plan_speed: c.plans ? `${c.plans.download_mbps}/${c.plans.upload_mbps} Mbps` : '',
    amount: p ? p.amount : c.monthly_fee, status: p ? p.status : 'Pending'
  }).select('id').single())).id;
}

/* Forms and dialogs */
function showErrors(root, errs) {
  $$('.err', root).forEach(p => { p.textContent = errs[p.dataset.for] || ''; });
  $$('.input', root).forEach(i => i.classList.toggle('invalid', !!errs[i.id]));
  const first = Object.keys(errs)[0];
  if (first) { const el = $('#' + first, root); if (el) el.focus(); }
  return !first;
}
function openModal(title, bodyHtml) {
  closeModal();
  const b = document.createElement('div');
  b.className = 'modal-back'; b.id = 'modal';
  b.innerHTML = `<div class="modal" role="dialog" aria-modal="true" aria-label="${esc(title)}"><div class="modal-head"><h2>${esc(title)}</h2><button type="button" class="icon-btn" data-close aria-label="Close"><i data-lucide="x"></i></button></div><div class="modal-body">${bodyHtml}</div></div>`;
  b.addEventListener('mousedown', e => { if (e.target === b) closeModal(); });
  b.addEventListener('click', e => { if (e.target.closest('[data-close]')) closeModal(); });
  document.body.appendChild(b); icons();
  const f = $('input:not([disabled]),select:not([disabled]),textarea', b); if (f) f.focus();
  return b;
}
function closeModal() { const m = $('#modal'); if (m) m.remove(); }
document.addEventListener('keydown', e => { if (e.key === 'Escape') closeModal(); });
function confirmDialog(msg, okLabel = 'Delete') {
  return new Promise(res => {
    const b = openModal('Please confirm', `<p class="muted-p">${esc(msg)}</p><div class="actions"><button type="button" class="btn ghost" data-close>Cancel</button><button type="button" class="btn danger" id="cfOk">${esc(okLabel)}</button></div>`);
    $('#cfOk', b).onclick = () => { closeModal(); res(true); };
    b.addEventListener('click', e => { if (e.target.closest('[data-close]')) res(false); });
    b.addEventListener('mousedown', e => { if (e.target === b) res(false); });
  });
}

/* App shell: sidebar, top bar, auth guard */
const NAV = [['index.html', 'layout-dashboard', 'Dashboard'], ['users.html', 'users', 'Customers'], ['add-user.html', 'user-plus', 'Add customer'],
  ['plans.html', 'package', 'Packages'], ['payments.html', 'wallet', 'Payments'], ['invoice.html', 'file-text', 'Invoices'],
  ['reports.html', 'trending-up', 'Reports'], ['speed-test.html', 'gauge', 'Speed Test'], ['settings.html', 'settings', 'Settings']];

function initShell(page, title, session) {
  document.title = `${title} · NetConnect Pro`;
  $('#sidebar').innerHTML = `<a class="brand" href="index.html"><img src="assets/logo.png" alt=""><span>NetConnect Pro</span></a><nav class="nav">${NAV.map(([h, i, l]) => `<a href="${h}" class="${h === page ? 'active' : ''}"${h === page ? ' aria-current="page"' : ''}><i data-lucide="${i}"></i>${l}</a>`).join('')}</nav><div class="side-foot">ISP customer and payment manager</div><a class="side-profile" href="settings.html#profileForm" aria-label="Open admin profile"><span class="profile-heading"><img class="admin-profile-icon" src="assets/admin-profile.svg" alt=""><strong>Admin</strong></span></a>`;
  $('#topbar').innerHTML = `<button type="button" class="icon-btn menu-btn" id="menuBtn" aria-label="Open menu"><i data-lucide="menu"></i></button><h1>${esc(title)}</h1><span class="user-email">${esc(session.user.email)}</span><button type="button" class="btn ghost sm" id="logoutBtn"><i data-lucide="log-out"></i>Log out</button>`;
  const scrim = document.createElement('div'); scrim.className = 'scrim'; document.body.appendChild(scrim);
  const toggle = open => { $('#sidebar').classList.toggle('open', open); scrim.classList.toggle('show', open); };
  $('#menuBtn').onclick = () => toggle(true);
  scrim.onclick = () => toggle(false);
  $('#logoutBtn').onclick = signOut;
}
async function bootPage(page, title, init) {
  if (!db) {
    document.body.innerHTML = '<main class="login-wrap"><div class="card login-card"><h2>Setup needed</h2><p class="muted" style="margin-top:8px">Add your Supabase URL and anon key in js/supabase.js, then reload. See README.md.</p></div></main>';
    return;
  }
  const session = await requireAuth();
  if (!session) return;
  initShell(page, title, session);
  icons();
  if (init) { await run(() => init(session)); icons(); }
}

/* Dashboard */
// Create this month's pending bills once per active customer. The database unique
// constraint on (customer_id, payment_month) makes this safe to run on every dashboard visit.
async function ensureMonthlyBills(month) {
  const customers = await fetchAll(() => db.from('customers')
    .select('id,monthly_fee,account_status')
    .eq('account_status', 'Active')
    .order('id'));
  const existing = await fetchAll(() => db.from('payments')
    .select('id,customer_id,payment_month')
    .eq('payment_month', month)
    .order('id'));
  const byCustomer = new Map(existing.map(p => [p.customer_id, p]));
  for (const customer of customers) {
    let payment = byCustomer.get(customer.id);
    if (!payment) {
      const { data, error } = await db.from('payments').insert({
        customer_id: customer.id,
        amount: Number(customer.monthly_fee),
        payment_month: month,
        payment_date: todayStr(),
        payment_method: 'Cash',
        status: 'Pending',
        transaction_ref: null
      }).select('id').single();
      if (error && error.code !== '23505') throw error;
      if (data) payment = data;
      else payment = await must(db.from('payments').select('id').eq('customer_id', customer.id).eq('payment_month', month).single());
    }
    await ensureInvoice(customer.id, month);
  }
}

async function loadDashboard() {
  const count = async f => {
    let q = db.from('customers').select('id', { count: 'exact', head: true });
    if (f) q = f(q);
    const { count: n, error } = await q; if (error) throw error; return n || 0;
  };
  // All dashboard billing periods follow Pakistan Standard Time, not the device timezone.
  const pkParts = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Karachi', year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(new Date());
  const pk = Object.fromEntries(pkParts.map(p => [p.type, p.value]));
  const pkYear = Number(pk.year), pkMonthIndex = Number(pk.month) - 1;
  const cur = `${pk.year}-${pk.month}-01`;
  // First dashboard visit in a new month creates pending bills and matching invoices.
  await ensureMonthlyBills(cur);
  const months = Array.from({ length: 12 }, (_, i) => new Date(Date.UTC(pkYear, pkMonthIndex - 11 + i, 1)).toISOString().slice(0, 10));
  const [total, active, inactive, pays, recentC, recentP, installations] = await Promise.all([
    count(), count(q => q.eq('account_status', 'Active')), count(q => q.eq('account_status', 'Inactive')),
    fetchAll(() => db.from('payments').select('customer_id,amount,status,payment_method,payment_month,payment_date').order('payment_month', { ascending: false }).order('id')),
    must(db.from('customers').select('customer_code,full_name,account_status,created_at,plans!customers_plan_id_fkey(name)').order('created_at', { ascending: false }).limit(5)),
    must(db.from('payments').select('payment_code,amount,status,payment_date,customers!payments_customer_id_fkey(full_name)').order('created_at', { ascending: false }).limit(5)),
    fetchAll(() => db.from('customers').select('id,customer_code,full_name,installation_date,created_at,payment_status,plans!customers_plan_id_fkey(name)').order('installation_date', { ascending: false }).order('id'))
  ]);
  const thisMonth = pays.filter(p => p.payment_month === cur);
  const paid = thisMonth.filter(p => p.status === 'Paid');
  const pending = thisMonth.filter(p => p.status === 'Pending');
  const overdue = thisMonth.filter(p => p.status === 'Overdue');
  // Income means money actually received during the current Pakistan calendar month.
  const paidThisCalendarMonth = pays.filter(p => p.status === 'Paid' && String(p.payment_date || '').slice(0, 7) === `${pk.year}-${pk.month}`);
  const sumAmount = rows => rows.reduce((sum, p) => sum + Number(p.amount || 0), 0);
  const allPaid = pays.filter(p => p.status === 'Paid');
  const allPending = pays.filter(p => p.status === 'Pending');
  const allOverdue = pays.filter(p => p.status === 'Overdue');
  const stat = (icon, label, val, cls = '') => `<div class="stat ${cls}"><div class="stat-ico"><i data-lucide="${icon}"></i></div><div><p class="stat-label">${label}</p><p class="stat-val">${val}</p></div></div>`;
  $('#stats').innerHTML = stat('users', 'Total customers', total) + stat('user-check', 'Active customers', active) + stat('user-x', 'Inactive customers', inactive)
    + stat('banknote', 'Income this month', money(sumAmount(paidThisCalendarMonth)), 'accent')
    + stat('circle-check', 'Paid this month', paidThisCalendarMonth.length) + stat('clock', 'Pending this month', pending.length);
  // All-time collection includes paid records from previous months as well as the current month.
  $('#allTimeCollection').innerHTML =
    stat('wallet', 'Total received', money(sumAmount(allPaid)), 'accent') +
    stat('receipt', 'Paid payments', allPaid.length) +
    stat('clock-3', 'Pending amount', money(sumAmount(allPending))) +
    stat('alert-circle', 'Overdue amount', money(sumAmount(allOverdue)));
  $('#allTimeCollectionNote').textContent = `${pays.length} payment records across all months · ${allPaid.length} paid, ${allPending.length} pending, ${allOverdue.length} overdue`;
  // Collection summary is month-scoped and separates paid collections from unpaid dues.
  $('#monthCollection').innerHTML =
    stat('wallet', 'Total recorded', money(sumAmount(thisMonth))) +
    stat('badge-check', 'Collected', money(sumAmount(paid)), 'accent') +
    stat('clock-3', 'Pending amount', money(sumAmount(pending))) +
    stat('alert-circle', 'Overdue amount', money(sumAmount(overdue)));
  $('#monthCollectionTitle').textContent = `${fmtMonth(cur)} collection summary`;
  $('#monthCollectionNote').textContent = `${fmtMonth(cur)} · ${thisMonth.length} payment record${thisMonth.length === 1 ? '' : 's'} · Paid ${paid.length}, Pending ${pending.length}, Overdue ${overdue.length}`;
  // Installation summaries use the installation date and Pakistan local calendar.
  const pkToday = `${pk.year}-${pk.month}-${pk.day}`;
  const pkMonth = `${pk.year}-${pk.month}`;
  const todayInstalls = installations.filter(c => c.installation_date === pkToday);
  const monthInstalls = installations.filter(c => String(c.installation_date || '').slice(0, 7) === pkMonth);
  const latestPaymentByCustomer = new Map();
  [...pays].sort((a, b) => String(b.payment_month).localeCompare(String(a.payment_month))).forEach(p => {
    if (!latestPaymentByCustomer.has(p.customer_id)) latestPaymentByCustomer.set(p.customer_id, p);
  });
  const installRow = c => {
    const payment = latestPaymentByCustomer.get(c.id);
    const method = payment && payment.payment_method ? payment.payment_method : 'Method not recorded';
    const status = payment && payment.status ? payment.status : (c.payment_status || 'Pending');
    return `<div class="row install-row"><div class="install-customer"><strong>${esc(c.full_name)}</strong><small>ID: ${esc(c.customer_code)} · ${esc(c.plans ? c.plans.name : 'Package unavailable')}</small><span class="install-payment"><span>${esc(method)}</span><span class="install-separator">·</span>${badge(status)}</span></div><div class="end install-date"><strong>${fmtDate(c.installation_date)}</strong><small>Installed</small></div></div>`;
  };
  $('#todayInstallCount').textContent = `${todayInstalls.length} installation${todayInstalls.length === 1 ? '' : 's'}`;
  $('#monthInstallCount').textContent = `${monthInstalls.length} installation${monthInstalls.length === 1 ? '' : 's'}`;
  $('#todayInstallations').innerHTML = todayInstalls.length ? todayInstalls.map(installRow).join('') : '<div class="empty">No packages installed today.</div>';
  $('#monthInstallations').innerHTML = monthInstalls.length ? monthInstalls.map(installRow).join('') : '<div class="empty">No packages installed this month.</div>';
  const updateDashboardClock = () => {
    const nowPK = new Date();
    const timeEl = $('#clockTime'), dateEl = $('#clockDate');
    if (timeEl) timeEl.textContent = new Intl.DateTimeFormat('en-PK', { timeZone: 'Asia/Karachi', hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: true }).format(nowPK);
    if (dateEl) dateEl.textContent = new Intl.DateTimeFormat('en-PK', { timeZone: 'Asia/Karachi', weekday: 'long', day: '2-digit', month: 'long', year: 'numeric' }).format(nowPK);
  };
  updateDashboardClock();
  if (window._dashboardClockTimer) clearInterval(window._dashboardClockTimer);
  window._dashboardClockTimer = setInterval(updateDashboardClock, 1000);
  $('#recentCustomers').innerHTML = recentC.length ? recentC.map(c => `<div class="row"><div><strong>${esc(c.full_name)}</strong><small>${esc(c.customer_code)} · ${esc(c.plans ? c.plans.name : 'No package')}</small></div>${badge(c.account_status)}</div>`).join('')
    : '<div class="empty">No customers yet. <a href="add-user.html">Add a customer</a>.</div>';
  $('#recentPayments').innerHTML = recentP.length ? recentP.map(p => `<div class="row"><div><strong>${esc(p.customers ? p.customers.full_name : 'Deleted customer')}</strong><small>${esc(p.payment_code)} · ${fmtDate(p.payment_date)}</small></div><div class="end"><strong>${money(p.amount)}</strong>${badge(p.status)}</div></div>`).join('')
    : '<div class="empty">No payments yet. <a href="payments.html">Record a payment</a>.</div>';
  if (window._dashboardIncomeChart) { window._dashboardIncomeChart.destroy(); window._dashboardIncomeChart = null; }
  if (window.Chart) {
    Chart.defaults.color = '#8f9cc6'; Chart.defaults.font.family = 'Manrope, sans-serif';
    const sums = months.map(m => pays.filter(p => p.status === 'Paid' && p.payment_month === m).reduce((s, p) => s + Number(p.amount), 0));
    window._dashboardIncomeChart = new Chart($('#incomeChart'), {
      type: 'bar',
      data: { labels: months.map(m => fmtMonth(m)), datasets: [{ label: 'Income (PKR)', data: sums, backgroundColor: '#3b82f6', borderRadius: 6 }] },
      options: { maintainAspectRatio: false, plugins: { legend: { display: false } },
        scales: { x: { grid: { display: false } }, y: { beginAtZero: true, grid: { color: '#1a2757' }, ticks: { callback: v => Number(v).toLocaleString('en-PK') } } } }
    });
  }
  // Realtime subscription refreshes the income total when a payment is added, edited or deleted.
  if (!window._dashboardPaymentChannel) {
    window._dashboardPaymentChannel = db.channel('dashboard-payment-live')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'payments' }, () => {
        if (window._dashboardPaymentRefreshTimer) clearTimeout(window._dashboardPaymentRefreshTimer);
        window._dashboardPaymentRefreshTimer = setTimeout(() => run(loadDashboard), 500);
      }).subscribe();
  }
}
if (document.body.dataset.page === 'dashboard') bootPage('index.html', 'Dashboard', loadDashboard);
