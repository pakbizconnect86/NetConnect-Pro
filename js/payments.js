/* Payments: record, edit, delete, search, filter, create invoice */
let PAYMENTS = [], CUSTS = [], SHOWN = 100;
const METHODS = ['Cash', 'Easypaisa', 'JazzCash', 'Bank Transfer'];

async function loadPayments() {
  [PAYMENTS, CUSTS] = await Promise.all([
    fetchAll(() => db.from('payments').select('*, customers!payments_customer_same_tenant_fkey(customer_code,full_name)').order('payment_date', { ascending: false }).order('id')),
    fetchAll(() => db.from('customers').select('id,customer_code,full_name,monthly_fee').order('full_name').order('id'))
  ]);
  const keep = $('#fCustomer').value || new URLSearchParams(location.search).get('customer') || '';
  $('#fCustomer').innerHTML = '<option value="">All customers</option>' + CUSTS.map(c => `<option value="${c.id}">${esc(c.full_name)} (${esc(c.customer_code)})</option>`).join('');
  $('#fCustomer').value = keep;
  renderPayments();
  const params = new URLSearchParams(location.search);
  if (params.get('record') === '1' && params.get('customer')) {
    params.delete('record');
    history.replaceState({}, '', 'payments.html?' + params.toString());
    paymentForm(null);
  }
}

function filtered() {
  const q = $('#q').value.trim().toLowerCase(), cu = $('#fCustomer').value, st = $('#fStatus').value, f = $('#fFrom').value, t = $('#fTo').value;
  return PAYMENTS.filter(p => (!cu || p.customer_id === cu) && (!st || p.status === st) && (!f || p.payment_date >= f) && (!t || p.payment_date <= t)
    && (!q || [p.payment_code, p.transaction_ref, p.customers && p.customers.full_name, p.customers && p.customers.customer_code].some(v => (v || '').toLowerCase().includes(q))));
}

function renderPayments() {
  const list = filtered(), paidTotal = list.filter(p => p.status === 'Paid').reduce((s, p) => s + Number(p.amount), 0);
  $('#summary').textContent = `${list.length} payment${list.length === 1 ? '' : 's'} · ${money(paidTotal)} paid`;
  $('#rows').innerHTML = list.slice(0, SHOWN).map(p => `<tr>
    <td>${esc(p.payment_code)}</td>
    <td><strong>${esc(p.customers ? p.customers.full_name : 'Deleted customer')}</strong><small>${esc(p.customers ? p.customers.customer_code : '')}</small></td>
    <td class="num">${money(p.amount)}</td><td>${fmtMonth(p.payment_month)}</td><td>${fmtDate(p.payment_date)}</td>
    <td>${esc(p.payment_method)}</td><td>${badge(p.status)}</td><td>${esc(p.transaction_ref || '—')}</td>
    <td class="acts">
      <button class="icon-btn" data-act="invoice" data-id="${p.id}" aria-label="Invoice for ${esc(p.payment_code)}"><i data-lucide="file-text"></i></button>
      <button class="icon-btn" data-act="edit" data-id="${p.id}" aria-label="Edit ${esc(p.payment_code)}"><i data-lucide="pencil"></i></button>
      <button class="icon-btn del" data-act="delete" data-id="${p.id}" aria-label="Delete ${esc(p.payment_code)}"><i data-lucide="trash-2"></i></button></td></tr>`).join('');
  const empty = $('#empty');
  empty.hidden = list.length > 0;
  empty.innerHTML = PAYMENTS.length ? 'No payments match these filters.' : 'No payments yet. Use Record payment to add the first one.';
  $('#moreWrap').hidden = list.length <= SHOWN;
  icons();
}

function paymentForm(p) {
  const custOpts = CUSTS.map(c => `<option value="${c.id}" data-fee="${c.monthly_fee}">${esc(c.full_name)} (${esc(c.customer_code)})</option>`).join('');
  const b = openModal(p ? 'Edit payment' : 'Record payment', `<form id="payForm" novalidate><div class="form-grid">
    <div class="field span-2"><label for="f_cust">Customer</label><select id="f_cust" class="input" ${p ? 'disabled' : ''}><option value="">Select a customer</option>${custOpts}</select><p class="err" data-for="f_cust"></p></div>
    <div class="field"><label for="f_amount">Amount (PKR)</label><input id="f_amount" class="input" type="number" min="1" step="1" inputmode="numeric"><p class="err" data-for="f_amount"></p></div>
    <div class="field"><label for="f_month">Payment month</label><input id="f_month" class="input" type="month"><p class="err" data-for="f_month"></p></div>
    <div class="field"><label for="f_date">Payment date</label><input id="f_date" class="input" type="date"><p class="err" data-for="f_date"></p></div>
    <div class="field"><label for="f_method">Payment method</label><select id="f_method" class="input">${METHODS.map(m => `<option>${m}</option>`).join('')}</select></div>
    <div class="field"><label for="f_status">Payment status</label><select id="f_status" class="input"><option>Paid</option><option>Pending</option><option>Overdue</option></select></div>
    <div class="field"><label for="f_ref">Transaction reference</label><input id="f_ref" class="input" autocomplete="off"><p class="err" data-for="f_ref"></p></div>
  </div><div class="actions"><button type="button" class="btn ghost" data-close>Cancel</button><button class="btn primary" type="submit">${p ? 'Save changes' : 'Record payment'}</button></div></form>`);
  const set = (k, v) => { $('#f_' + k, b).value = v ?? ''; };
  if (p) { set('cust', p.customer_id); set('amount', p.amount); set('month', p.payment_month.slice(0, 7)); set('date', p.payment_date); set('method', p.payment_method); set('status', p.status); set('ref', p.transaction_ref); }
  else { set('month', monthStr().slice(0, 7)); set('date', todayStr()); set('cust', $('#fCustomer').value); const o = $('#f_cust', b).selectedOptions[0]; if (o && o.dataset.fee) set('amount', o.dataset.fee); }
  $('#f_cust', b).addEventListener('change', () => { const o = $('#f_cust', b).selectedOptions[0]; if (o && o.dataset.fee) set('amount', o.dataset.fee); });
  $('#payForm', b).addEventListener('submit', async e => {
    e.preventDefault();
    const v = k => $('#f_' + k, b).value.trim(), errs = {};
    if (!v('cust')) errs.f_cust = 'Select a customer.';
    if (!(Number(v('amount')) > 0)) errs.f_amount = 'Enter an amount greater than 0.';
    if (!v('month')) errs.f_month = 'Choose the billing month.';
    if (!v('date')) errs.f_date = 'Choose the payment date.';
    if (v('method') !== 'Cash' && !v('ref')) errs.f_ref = 'Enter the transaction reference for this payment method.';
    const month = v('month') ? v('month') + '-01' : '';
    if (month && v('cust') && PAYMENTS.some(x => x.customer_id === v('cust') && x.payment_month === month && (!p || x.id !== p.id)))
      errs.f_month = 'A payment record for this customer and month already exists. Edit that record instead.';
    if (!showErrors(b, errs)) return;
    const row = { amount: Number(v('amount')), payment_date: v('date'), payment_method: v('method'), payment_month: month, status: v('status'), transaction_ref: v('ref') || null };
    const r = await run(async () => {
      const { error } = p ? await db.from('payments').update(row).eq('id', p.id) : await db.from('payments').insert({ ...row, customer_id: v('cust') });
      if (error) { if (error.code === '23505') throw new Error('A payment record for this customer and month already exists.'); throw error; }
    }, p ? 'Payment updated' : 'Payment recorded');
    if (r.ok) {
      closeModal();
      if (!p) {
        const customerId = v('cust');
        const invoiceResult = await run(() => ensureInvoice(customerId, month));
        if (invoiceResult.ok) {
          toast('Payment recorded. Invoice created.');
          location.assign('invoice.html?id=' + invoiceResult.data);
          return;
        }
      }
      run(loadPayments);
    }
  });
}

function initPayments() {
  $('#q').addEventListener('input', debounce(() => { SHOWN = 100; renderPayments(); }, 150));
  ['#fCustomer', '#fStatus', '#fFrom', '#fTo'].forEach(s => $(s).addEventListener('change', () => { SHOWN = 100; renderPayments(); }));
  $('#clearBtn').addEventListener('click', () => { $('#q').value = ''; ['#fCustomer', '#fStatus', '#fFrom', '#fTo'].forEach(s => { $(s).value = ''; }); SHOWN = 100; renderPayments(); });
  $('#moreBtn').addEventListener('click', () => { SHOWN += 100; renderPayments(); });
  $('#addPay').addEventListener('click', () => paymentForm(null));
  $('#rows').addEventListener('click', async e => {
    const btn = e.target.closest('[data-act]'); if (!btn) return;
    const p = PAYMENTS.find(x => x.id === btn.dataset.id); if (!p) return;
    if (btn.dataset.act === 'edit') return paymentForm(p);
    if (btn.dataset.act === 'invoice') {
      const r = await run(() => ensureInvoice(p.customer_id, p.payment_month));
      if (r.ok) location.assign('invoice.html?id=' + r.data);
      return;
    }
    if (!await confirmDialog(`Delete payment ${p.payment_code} (${money(p.amount)})? This cannot be undone.`)) return;
    const r = await run(async () => { const { error } = await db.from('payments').delete().eq('id', p.id); if (error) throw error; }, 'Payment deleted');
    if (r.ok) run(loadPayments);
  });
  bootPage('payments.html', 'Payments', loadPayments);
}
initPayments();
