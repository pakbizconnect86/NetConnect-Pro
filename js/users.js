/* Customers: list, search, filters, details, delete, and the add / edit form */
let CUSTOMERS = [], PLANS = [];

async function loadUsers() {
  [CUSTOMERS, PLANS] = await Promise.all([
    fetchAll(() => db.from('customers').select('*, plans!customers_plan_id_fkey(name)').order('created_at', { ascending: false }).order('id')),
    fetchAll(() => db.from('plans').select('id,name').order('name').order('id'))
  ]);
  $('#fPlan').innerHTML = '<option value="">All packages</option>' + PLANS.map(p => `<option value="${p.id}">${esc(p.name)}</option>`).join('');
  await getSettings();
  renderUsers();
  renderPendingReminders();
}
function cleanPaymentDetail(value) {
  const v = String(value ?? '').trim();
  return v && v !== '.' && v !== '-' && v.toLowerCase() !== 'n/a' ? v : '';
}
function pendingReminderCustomers() {
  return CUSTOMERS.filter(c => ['Pending', 'Overdue'].includes(c.payment_status));
}
function reminderPhone(c) {
  let n = String(c.whatsapp || c.phone || '').replace(/\D/g, '');
  if (n.startsWith('0')) n = '92' + n.slice(1);
  else if (n.startsWith('3')) n = '92' + n;
  return n;
}
function reminderMessage(c) {
  const s = _settings || {};
  const easypaisaNumber = cleanPaymentDetail(s.easypaisa_number);
  const easypaisaName = cleanPaymentDetail(s.easypaisa_account_name);
  const raastId = cleanPaymentDetail(s.raast_id);
  const raastName = cleanPaymentDetail(s.raast_account_name);
  const paymentLines = [];
  if (easypaisaNumber) {
    paymentLines.push('*Easypaisa*');
    if (easypaisaName) paymentLines.push('Account Name: ' + easypaisaName);
    paymentLines.push('Number: ' + easypaisaNumber);
  }
  if (raastId) {
    paymentLines.push('*Raast*');
    if (raastName) paymentLines.push('Account Name: ' + raastName);
    paymentLines.push('Raast ID: ' + raastId);
  }
  const lines = [
    'Assalam-o-Alaikum ' + c.full_name + ',',
    '',
    'Aapki Rs. ' + money(c.monthly_fee).replace(/^Rs\\.?\\s*/i, '') + ' internet payment pending hai.',
    'Barah-e-karam jald payment jama karwa dein.',
    ...(paymentLines.length ? ['', '*Payment Details*', ...paymentLines] : []),
    '',
    'Shukriya,',
    cleanPaymentDetail(s.business_name) || 'Internet Service'
  ];
  return lines.join('\n');
}
function openReminder(c) {
  const phone = reminderPhone(c);
  if (!phone) { toast('Is customer ka phone number available nahi hai.', 'error'); return; }
  window.open('https://wa.me/' + phone + '?text=' + encodeURIComponent(reminderMessage(c)), '_blank', 'noopener');
}
async function sendReminderViaApi(c) {
  const phone = reminderPhone(c);
  if (!phone) { toast('Is customer ka WhatsApp number available nahi hai.', 'error'); return; }
  if (!window.confirm('Confirm: this customer has agreed to receive WhatsApp messages and has messaged your business within the last 24 hours?')) return;
  const message = reminderMessage(c);
  const result = await db.functions.invoke('netconnect-whatsapp-send', {
    body: { to: phone, message, opt_in_confirmed: true }
  });
  if (result.error || result.data?.error) {
    const detail = result.data?.error || result.error?.message || 'WhatsApp message could not be sent.';
    toast(detail, 'error');
    return;
  }
  const sentAt = new Date().toISOString();
  const { error } = await db.from('customers').update({ reminder_sent_at: sentAt }).eq('id', c.id);
  if (error) {
    toast('WhatsApp sent, but reminder status could not be saved. Refresh and check before sending again.', 'error');
    return;
  }
  c.reminder_sent_at = sentAt;
  renderPendingReminders();
  toast('WhatsApp reminder sent successfully.');
}

async function sendAllPendingReminders() {
  const candidates = pendingReminderCustomers().filter(c => !c.reminder_sent_at && reminderPhone(c));
  if (!candidates.length) {
    toast('No unsent pending reminders with a valid WhatsApp number.', 'error');
    return;
  }
  const ok = window.confirm(`Send WhatsApp reminders to ${candidates.length} pending/overdue customer(s)? Confirm that EVERY selected customer opted in and messaged your WhatsApp number within the last 24 hours. Messages outside the 24-hour window need an approved template.`);
  if (!ok) return;

  const button = $('#sendAllReminders');
  button.disabled = true;
  let sent = 0, failed = 0;
  try {
    for (const c of candidates) {
      const result = await db.functions.invoke('netconnect-whatsapp-send', {
        body: { to: reminderPhone(c), message: reminderMessage(c), opt_in_confirmed: true }
      });
      if (result.error || result.data?.error || !result.data?.success) {
        failed++;
        const detail = result.data?.error || result.error?.message || 'WhatsApp could not send this message.';
        toast(`Stopped after ${sent} sent. ${c.full_name}: ${detail}`, 'error');
        break;
      }
      const sentAt = new Date().toISOString();
      const { error } = await db.from('customers').update({ reminder_sent_at: sentAt }).eq('id', c.id);
      if (error) {
        failed++;
        toast(`WhatsApp sent to ${c.full_name}, but its reminder status could not be saved. Stop and check before retrying.`, 'error');
        break;
      }
      c.reminder_sent_at = sentAt;
      sent++;
      renderPendingReminders();
    }
  } finally {
    button.disabled = false;
  }
  if (sent) toast(`${sent} WhatsApp reminder(s) sent successfully.`);
  if (!failed && sent === candidates.length) renderPendingReminders();
}

function renderPendingReminders() {
  const list = pendingReminderCustomers();
  const unsent = list.filter(c => !c.reminder_sent_at);
  $('#reminderSummary').textContent = `${list.length} pending customer(s) · ${money(list.reduce((s,c) => s + Number(c.monthly_fee || 0), 0))} pending monthly amount · ${unsent.length} reminder(s) not marked sent`;
  $('#pendingReminderList').innerHTML = list.length ? list.map(c => `<div class="row"><div><strong>${esc(c.full_name)}</strong><small>${esc(c.customer_code)} · ${money(c.monthly_fee)} · ${esc(c.payment_status)}</small><small>${c.reminder_sent_at ? 'Reminder marked sent: ' + fmtDate(c.reminder_sent_at) : 'Reminder not sent'}</small></div><div class="end" style="display:flex;gap:6px;flex-wrap:wrap;justify-content:flex-end"><button type="button" class="btn primary sm" data-reminder-send="${c.id}">Send WhatsApp</button>${c.reminder_sent_at ? '<span class="badge green">Sent</span>' : ''}</div></div>`).join('') : '<div class="empty">Great! No customers currently marked Pending or Overdue.</div>';
  $('#sendNextReminder').disabled = !unsent.length;
  $('#sendAllReminders').disabled = !unsent.length;
  icons();
}
function renderUsers() {
  const q = $('#q').value.trim().toLowerCase(), a = $('#fAccount').value, p = $('#fPayment').value, pl = $('#fPlan').value;
  const list = CUSTOMERS.filter(c => (!a || c.account_status === a) && (!p || c.payment_status === p) && (!pl || c.plan_id === pl)
    && (!q || [c.full_name, c.phone, c.whatsapp, c.customer_code].some(v => (v || '').toLowerCase().includes(q))));
  $('#count').textContent = `${list.length} of ${CUSTOMERS.length} customers`;
  $('#rows').innerHTML = list.map(c => `<tr data-customer-row="${c.id}" tabindex="0" aria-label="View customer ${esc(c.full_name)}" style="cursor:pointer">
    <td>${esc(c.customer_code)}</td>
    <td><button type="button" class="customer-name-link" data-act="view" data-id="${c.id}" style="border:0;background:transparent;padding:0;color:inherit;font:inherit;font-weight:700;text-align:left;cursor:pointer;text-decoration:underline;text-decoration-color:transparent;text-underline-offset:3px">${esc(c.full_name)}</button></td>
    <td>${esc(c.phone)}</td>
    <td>${esc(c.plans ? c.plans.name : '—')}</td>
    <td class="num">${money(c.monthly_fee)}</td>
    <td>${badge(c.account_status)}</td>
    <td>${badge(c.payment_status)}</td>
    <td class="acts">
      <a class="icon-btn" href="payments.html?customer=${encodeURIComponent(c.id)}&record=1" aria-label="Record payment for ${esc(c.full_name)}" title="Record payment"><i data-lucide="wallet"></i></a>
      <button class="icon-btn" data-act="view" data-id="${c.id}" aria-label="View ${esc(c.full_name)}"><i data-lucide="eye"></i></button>
      <a class="icon-btn" href="add-user.html?id=${c.id}" aria-label="Edit ${esc(c.full_name)}"><i data-lucide="pencil"></i></a>
      <button class="icon-btn del" data-act="delete" data-id="${c.id}" aria-label="Delete ${esc(c.full_name)}"><i data-lucide="trash-2"></i></button>
    </td></tr>`).join('');
  const empty = $('#empty');
  empty.hidden = list.length > 0;
  empty.innerHTML = CUSTOMERS.length ? 'No customers match these filters.' : 'No customers yet. <a href="add-user.html">Add your first customer</a>.';
  renderPendingReminders();
  icons();
}

function showCustomer(c) {
  const kv = (l, v) => `<div><span>${l}</span><strong>${v}</strong></div>`;
  const b = openModal(c.full_name, `<div class="kv">
    ${kv('Customer ID', esc(c.customer_code))}${kv('Phone', esc(c.phone))}${kv('WhatsApp', esc(c.whatsapp || '—'))}
    ${kv('Package', esc(c.plans ? c.plans.name : '—'))}${kv('Monthly fee', money(c.monthly_fee))}${kv('Installed', fmtDate(c.installation_date))}
    ${kv('Account', badge(c.account_status))}${kv('Payment', badge(c.payment_status))}${kv('Added', fmtDate(c.created_at))}
  </div>
    <div class="actions"><a class="btn ghost" href="payments.html?customer=${encodeURIComponent(c.id)}"><i data-lucide="list"></i>Payment history</a><a class="btn primary" href="payments.html?customer=${encodeURIComponent(c.id)}&record=1"><i data-lucide="wallet"></i>Record payment</a><a class="btn ghost" href="add-user.html?id=${encodeURIComponent(c.id)}"><i data-lucide="pencil"></i>Edit</a></div>`);
  icons();
  return b;
}

function initUsersList() {
  ['#q'].forEach(s => $(s).addEventListener('input', debounce(renderUsers, 150)));
  ['#fAccount', '#fPayment', '#fPlan'].forEach(s => $(s).addEventListener('change', renderUsers));
  $('#sendAllReminders').addEventListener('click', sendAllPendingReminders);
  $('#sendNextReminder').addEventListener('click', async () => {
    const next = pendingReminderCustomers().find(c => !c.reminder_sent_at && reminderPhone(c));
    if (next) await sendReminderViaApi(next);
    else toast('No unsent pending reminders with a valid phone number.');
  });
  $('#pendingReminderList').addEventListener('click', async e => {
    const send = e.target.closest('[data-reminder-send]');
    const mark = e.target.closest('[data-reminder-sent]');
    if (send) {
      const c = CUSTOMERS.find(x => x.id === send.dataset.reminderSend);
      if (c) await sendReminderViaApi(c);
    }
    if (mark) {
      const c = CUSTOMERS.find(x => x.id === mark.dataset.reminderSent);
      if (!c) return;
      const r = await run(async () => {
        const { error } = await db.from('customers').update({ reminder_sent_at: new Date().toISOString() }).eq('id', c.id);
        if (error) throw error;
      }, 'Reminder marked as sent');
      if (r.ok) { c.reminder_sent_at = new Date().toISOString(); renderPendingReminders(); }
    }
  });
  $('#rows').addEventListener('click', async e => {
    // Keep action controls independent: pencil edits, wallet records payment, trash deletes.
    if (e.target.closest('a, button')) {
      const btn = e.target.closest('[data-act]');
      if (!btn) return;
      const c = CUSTOMERS.find(x => x.id === btn.dataset.id); if (!c) return;
      if (btn.dataset.act === 'view') return showCustomer(c);
      if (btn.dataset.act === 'delete') {
        if (!await confirmDialog(`Delete ${c.full_name} (${c.customer_code})? Their payments and invoices will also be deleted. This cannot be undone.`)) return;
        const r = await run(async () => { const { error } = await db.from('customers').delete().eq('id', c.id); if (error) throw error; }, 'Customer deleted');
        if (r.ok) { CUSTOMERS = CUSTOMERS.filter(x => x.id !== c.id); renderUsers(); }
      }
      return;
    }
    const row = e.target.closest('[data-customer-row]');
    if (!row) return;
    const c = CUSTOMERS.find(x => x.id === row.dataset.customerRow);
    if (c) showCustomer(c);
  });
  $('#rows').addEventListener('keydown', e => {
    if (!['Enter', ' '].includes(e.key) || e.target.closest('a, button')) return;
    const row = e.target.closest('[data-customer-row]');
    if (!row) return;
    e.preventDefault();
    const c = CUSTOMERS.find(x => x.id === row.dataset.customerRow);
    if (c) showCustomer(c);
  });
  bootPage('users.html', 'Customers', loadUsers);
}

/* Add / edit form */
function renderExistingCustomerSearch(customers, query = '') {
  const host = $('#existingCustomerResults');
  if (!host) return;
  const q = query.trim().toLowerCase();
  if (!q) {
    host.innerHTML = '<p class="muted">Start typing to find an existing customer.</p>';
    return;
  }
  const matches = customers.filter(c => [c.full_name, c.customer_code, c.phone, c.whatsapp]
    .some(v => String(v || '').toLowerCase().includes(q))).slice(0, 8);
  host.innerHTML = matches.length ? matches.map(c => `<div class="row"><div><strong>${esc(c.full_name)}</strong><small>${esc(c.customer_code)} · ${esc(c.phone || 'No phone')} · ${money(c.monthly_fee)}</small><small>${esc(c.payment_status || 'Pending')} billing status</small></div><div class="end"><a class="btn primary sm" href="payments.html?customer=${encodeURIComponent(c.id)}&record=1">Open billing</a><a class="btn ghost sm" href="add-user.html?id=${encodeURIComponent(c.id)}">Edit</a></div></div>`).join('')
    : '<p class="empty">No existing customer found. You can add a new customer below.</p>';
}
async function initCustomerForm() {
  const id = new URLSearchParams(location.search).get('id');
  const form = $('#custForm');
  const [plans, cust, existingCustomers] = await Promise.all([
    must(db.from('plans').select('*').order('name')),
    id ? must(db.from('customers').select('*').eq('id', id).single()) : null,
    id ? Promise.resolve([]) : fetchAll(() => db.from('customers').select('id,customer_code,full_name,phone,whatsapp,monthly_fee,payment_status').order('full_name').order('id'))
  ]);
  const existingSearch = $('#existingCustomerSearch');
  if (existingSearch) {
    existingSearch.addEventListener('input', debounce(() => renderExistingCustomerSearch(existingCustomers, existingSearch.value), 120));
  }
  const usable = plans.filter(p => p.status === 'Active' || (cust && cust.plan_id === p.id));
  $('#plan_id').innerHTML = '<option value="">Select a package</option>' + usable.map(p => `<option value="${p.id}" data-price="${p.monthly_price}">${esc(p.name)} · ${p.download_mbps} Mbps · ${money(p.monthly_price)}</option>`).join('');
  if (!usable.length) $('#planHint').innerHTML = 'No active packages yet. <a class="link" href="plans.html">Create a package</a> first.';
  $('#installation_date').value = todayStr();
  $('#plan_id').addEventListener('change', () => {
    const o = $('#plan_id').selectedOptions[0];
    if (o && o.dataset.price) $('#monthly_fee').value = o.dataset.price;
  });
  if (cust) {
    $('#formTitle').textContent = 'Edit customer';
    $('#saveBtn').textContent = 'Save changes';
    for (const k of ['customer_code', 'full_name', 'phone', 'whatsapp', 'plan_id', 'monthly_fee', 'installation_date', 'account_status', 'payment_status'])
      $('#' + k).value = cust[k] ?? '';
  }
  form.addEventListener('submit', async e => {
    e.preventDefault();
    const v = k => $('#' + k).value.trim();
    const errs = {};
    if (!v('customer_code')) errs.customer_code = 'Enter a customer ID.';
    if (!/^[A-Za-z0-9_-]{2,40}$/.test(v('customer_code'))) errs.customer_code = 'Use 2–40 letters, numbers, hyphens or underscores.';
    if (!v('full_name')) errs.full_name = 'Enter the customer’s full name.';
    if (v('phone') && !/^[0-9+][0-9\\s-]{8,14}$/.test(v('phone'))) errs.phone = 'Enter a valid phone number, for example 0300 1234567, or leave it empty.';
    if (v('whatsapp') && !/^[0-9+][0-9\s-]{8,14}$/.test(v('whatsapp'))) errs.whatsapp = 'Enter a valid WhatsApp number or leave it empty.';
    if (!v('plan_id')) errs.plan_id = 'Select an internet package.';
    if (v('monthly_fee') === '' || Number(v('monthly_fee')) < 0 || isNaN(Number(v('monthly_fee')))) errs.monthly_fee = 'Enter the monthly fee (0 or more).';
    if (!v('installation_date')) errs.installation_date = 'Choose the installation date.';
    if (!showErrors(form, errs)) return;
    const row = { customer_code: v('customer_code'), full_name: v('full_name'), phone: v('phone') || null, whatsapp: v('whatsapp') || null, plan_id: v('plan_id'),
      monthly_fee: Number(v('monthly_fee')), installation_date: v('installation_date'), account_status: v('account_status'), payment_status: v('payment_status'), address: '' }; // Legacy database compatibility: address field is hidden in the form.
    const btn = $('#saveBtn'); btn.disabled = true;
    const r = await run(async () => {
      if (id) { const { error } = await db.from('customers').update(row).eq('id', id); if (error) throw error; return null; }
      return await must(db.from('customers').insert({ ...row, payment_status: 'Pending' }).select('id,customer_code').single());
    });
    if (r.ok) {
      toast(id ? 'Customer updated' : `Customer ${r.data.customer_code} added`);
      setTimeout(() => location.assign(id ? 'users.html' : `payments.html?customer=${r.data.id}&record=1`), 500);
    } else btn.disabled = false;
  });
}

const _page = document.body.dataset.page;
if (_page === 'users') initUsersList();
if (_page === 'add-user') { const editing = new URLSearchParams(location.search).has('id'); bootPage(editing ? 'users.html' : 'add-user.html', editing ? 'Edit customer' : 'Add customer', initCustomerForm); }
