/* Invoices: list, create, printable invoice view */
let INVOICES = [], ICUSTS = [];

async function loadInvoices() {
  INVOICES = await fetchAll(() => db.from('invoices').select('*, customers(customer_code,full_name)').order('created_at', { ascending: false }).order('id'));
  renderInvoices();
}
function renderInvoices() {
  const q = $('#q').value.trim().toLowerCase();
  const list = INVOICES.filter(i => !q || [i.invoice_number, i.customers && i.customers.full_name, i.customers && i.customers.customer_code].some(v => (v || '').toLowerCase().includes(q)));
  $('#rows').innerHTML = list.map(i => `<tr>
    <td><strong>${esc(i.invoice_number)}</strong></td>
    <td>${esc(i.customers ? i.customers.full_name : '—')}<small>${esc(i.customers ? i.customers.customer_code : '')}</small></td>
    <td>${fmtMonth(i.billing_month)}</td><td class="num">${money(i.amount)}</td><td>${badge(i.status)}</td>
    <td class="acts"><a class="icon-btn" href="invoice.html?id=${i.id}" aria-label="Open ${esc(i.invoice_number)}"><i data-lucide="eye"></i></a>
    <button class="icon-btn del" data-id="${i.id}" aria-label="Delete ${esc(i.invoice_number)}"><i data-lucide="trash-2"></i></button></td></tr>`).join('');
  const empty = $('#empty');
  empty.hidden = list.length > 0;
  empty.innerHTML = INVOICES.length ? 'No invoices match your search.' : 'No invoices yet. Use New invoice, or the invoice button on the Payments page.';
  icons();
}

function newInvoiceForm() {
  const b = openModal('New invoice', `<form id="invForm" novalidate><div class="form-grid">
    <div class="field span-2"><label for="f_cust">Customer</label><select id="f_cust" class="input"><option value="">Select a customer</option>${ICUSTS.map(c => `<option value="${c.id}">${esc(c.full_name)} (${esc(c.customer_code)})</option>`).join('')}</select><p class="err" data-for="f_cust"></p></div>
    <div class="field span-2"><label for="f_month">Billing month</label><input id="f_month" class="input" type="month" value="${monthStr().slice(0, 7)}"><p class="err" data-for="f_month"></p></div>
  </div><p class="hint">If a payment exists for that month, the invoice uses its amount and status. Otherwise it uses the customer’s monthly fee and shows Pending.</p>
  <div class="actions"><button type="button" class="btn ghost" data-close>Cancel</button><button class="btn primary" type="submit">Generate invoice</button></div></form>`);
  $('#invForm', b).addEventListener('submit', async e => {
    e.preventDefault();
    const cust = $('#f_cust', b).value, month = $('#f_month', b).value, errs = {};
    if (!cust) errs.f_cust = 'Select a customer.';
    if (!month) errs.f_month = 'Choose the billing month.';
    if (!showErrors(b, errs)) return;
    const r = await run(() => ensureInvoice(cust, month + '-01'));
    if (r.ok) location.assign('invoice.html?id=' + r.data);
  });
}

async function showInvoice(id) {
  $('#docView').hidden = false;
  const [inv, s] = await Promise.all([must(db.from('invoices').select('*, customers(*)').eq('id', id).single()), getSettings()]);
  const c = inv.customers || {};
  $('#invoice').innerHTML = `
    <div class="inv-head">
      <div class="inv-biz">${s.logo_url ? `<img src="${esc(s.logo_url)}" alt="">` : ''}<div><h2>${esc(s.business_name)}</h2><p>${esc(s.address || '')}</p><p>${esc(s.phone || '')}</p></div></div>
      <div class="inv-meta"><h2>INVOICE</h2><p><strong>${esc(inv.invoice_number)}</strong></p><p>Issued ${fmtDate(inv.issued_at)}</p><p style="margin-top:6px"><span class="stamp ${esc(inv.status)}">${esc(inv.status)}</span></p></div>
    </div>
    <div class="inv-grid">
      <div><h3>Billed to</h3><p><strong>${esc(c.full_name || '—')}</strong></p><p>Customer ID: ${esc(c.customer_code || '—')}</p><p>${esc(c.phone || '')}</p><p>${esc(c.address || '')}</p></div>
      <div><h3>Billing period</h3><p><strong>${fmtMonth(inv.billing_month)}</strong></p><p>Currency: ${esc(s.currency || 'PKR')}</p></div>
    </div>
    <div class="table-wrap"><table class="inv-table"><thead><tr><th>Description</th><th>Speed</th><th>Month</th><th class="num">Amount</th></tr></thead>
      <tbody><tr><td>${esc(inv.plan_name)} · monthly internet service</td><td>${esc(inv.plan_speed || '—')}</td><td>${fmtMonth(inv.billing_month)}</td><td class="num">${money(inv.amount)}</td></tr></tbody></table></div>
    <div class="inv-total"><span>Total</span><span>${money(inv.amount)}</span></div>
    <p class="inv-foot">Thank you for choosing ${esc(s.business_name)}.</p>`;
  document.title = `${inv.invoice_number} · NetConnect Pro`;
  const shareBtn = document.createElement('button');
  shareBtn.type = 'button';
  shareBtn.className = 'btn primary';
  shareBtn.id = 'whatsappShareBtn';
  shareBtn.innerHTML = '<i data-lucide="message-circle"></i> Share to WhatsApp';
  document.querySelector('#docView .toolbar').appendChild(shareBtn);
  shareBtn.addEventListener('click', async () => {
    const rawPhone = String(c.phone || '').replace(/\\D/g, '');
    let phone = rawPhone;
    if (phone.startsWith('0')) phone = '92' + phone.slice(1);
    else if (phone.startsWith('3')) phone = '92' + phone;
    if (!phone || phone.length < 10) {
      toast('Customer WhatsApp number is missing or invalid. Update the customer phone first.', 'error');
      return;
    }
    const message = [
      `السلام علیکم ${c.full_name || ''} صاحب،`,
      '',
      'آپ کا ماہانہ انٹرنیٹ بل تیار ہے۔',
      '',
      'Invoice Details',
      `Invoice No: ${inv.invoice_number}`,
      `Customer ID: ${c.customer_code || '—'}`,
      `Billing Month: ${fmtMonth(inv.billing_month)}`,
      `Package: ${inv.plan_name || '—'}${inv.plan_speed ? ' (' + inv.plan_speed + ')' : ''}`,
      `Total Amount: ${money(inv.amount)}`,
      `Payment Status: ${inv.status === 'paid' ? 'Paid ✅' : inv.status}`,
      '',
      'آپ کے اعتماد کا شکریہ!',
      '',
      `${s.business_name || 'NetConnect Pro'} Internet Services`,
      'ہماری سروس استعمال کرنے کا شکریہ۔'
    ].join('\\n');

    if (typeof html2pdf === 'undefined') {
      toast('PDF generator load nahi hua. Please refresh and try again.', 'error');
      return;
    }
    const originalLabel = shareBtn.innerHTML;
    shareBtn.disabled = true;
    shareBtn.innerHTML = '<i data-lucide="loader-circle"></i> Preparing PDF...';
    icons();
    try {
      const filename = `${inv.invoice_number}-${(c.customer_code || 'customer').replace(/[^a-z0-9_-]/gi, '')}.pdf`;
      const options = {
        margin: [10, 10, 10, 10],
        filename,
        image: { type: 'jpeg', quality: 0.98 },
        html2canvas: { scale: 2, useCORS: true, backgroundColor: '#ffffff' },
        jsPDF: { unit: 'mm', format: 'a4', orientation: 'portrait' }
      };
      const blob = await html2pdf().set(options).from($('#invoice')).outputPdf('blob');
      const file = new File([blob], filename, { type: 'application/pdf' });
      if (navigator.share && navigator.canShare && navigator.canShare({ files: [file] })) {
        await navigator.share({ files: [file], title: `Invoice ${inv.invoice_number}`, text: message });
      } else {
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = filename;
        document.body.appendChild(a);
        a.click();
        a.remove();
        setTimeout(() => URL.revokeObjectURL(url), 60000);
        toast('Invoice PDF downloaded. WhatsApp mein chat khol kar attachment se PDF select kar dein.', 'success');
      }
    } catch (err) {
      if (err && err.name !== 'AbortError') {
        console.error('Invoice PDF share failed:', err);
        toast('PDF share nahi ho saka. Please Download / Print PDF use karein.', 'error');
      }
    } finally {
      shareBtn.disabled = false;
      shareBtn.innerHTML = originalLabel;
      icons();
    }
  });
  icons();
}

async function initInvoices(session) {
  const id = new URLSearchParams(location.search).get('id');
  $('#printBtn').addEventListener('click', () => window.print());
  if (id) return showInvoice(id);
  $('#listView').hidden = false;
  $('#q').addEventListener('input', debounce(renderInvoices, 150));
  $('#newInv').addEventListener('click', async () => {
    if (!ICUSTS.length) { const r = await run(() => fetchAll(() => db.from('customers').select('id,customer_code,full_name').order('full_name').order('id'))); if (!r.ok) return; ICUSTS = r.data; }
    if (!ICUSTS.length) { toast('Add a customer before creating an invoice.', 'error'); return; }
    newInvoiceForm();
  });
  $('#rows').addEventListener('click', async e => {
    const btn = e.target.closest('button[data-id]'); if (!btn) return;
    const inv = INVOICES.find(x => x.id === btn.dataset.id); if (!inv) return;
    if (!await confirmDialog(`Delete invoice ${inv.invoice_number}? This cannot be undone.`)) return;
    const r = await run(async () => { const { error } = await db.from('invoices').delete().eq('id', inv.id); if (error) throw error; }, 'Invoice deleted');
    if (r.ok) run(loadInvoices);
  });
  return loadInvoices();
}
bootPage('invoice.html', 'Invoices', initInvoices);
