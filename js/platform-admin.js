(async function () {
  const msg = document.getElementById('platformMsg'), rows = document.getElementById('requestRows');
  const show = value => { msg.textContent = value; msg.hidden = !value; };
  if (!db) return show('Supabase is not configured.');
  const { data: { session } } = await db.auth.getSession();
  if (!session) { location.replace('login.html'); return; }
  const { data: access, error: accessError } = await db.from('platform_admins').select('user_id').eq('user_id', session.user.id).maybeSingle();
  if (accessError || !access) { await db.auth.signOut(); location.replace('login.html?denied=1'); return; }
  document.getElementById('platformLogout').addEventListener('click', async () => { await db.auth.signOut(); location.replace('login.html'); });
  document.getElementById('refreshRequests').addEventListener('click', load);
  document.getElementById('refreshPayments').addEventListener('click', loadSubscriptionPayments);
  document.getElementById('platformPaymentSettingsForm').addEventListener('submit', savePlatformPaymentSettings);
  async function loadPlatformPaymentSettings() {
    const { data, error } = await db.from('platform_payment_settings').select('*').eq('id', 1).maybeSingle();
    if (error) { show('Could not load payment account settings: '+error.message); return; }
    const values = data || {};
    const fields = {
      pp_jazz_title: values.jazzcash_account_title, pp_jazz_number: values.jazzcash_number,
      pp_easy_title: values.easypaisa_account_title, pp_easy_number: values.easypaisa_number,
      pp_bank_name: values.bank_name, pp_bank_title: values.bank_account_title,
      pp_bank_number: values.bank_account_number, pp_bank_iban: values.bank_iban,
      pp_instructions: values.payment_instructions
    };
    Object.entries(fields).forEach(([id, value]) => { document.getElementById(id).value = value || ''; });
  }
  async function savePlatformPaymentSettings(event) {
    event.preventDefault();
    const val = id => document.getElementById(id).value.trim() || null;
    const payload = {
      id: 1, jazzcash_account_title: val('pp_jazz_title'), jazzcash_number: val('pp_jazz_number'),
      easypaisa_account_title: val('pp_easy_title'), easypaisa_number: val('pp_easy_number'),
      bank_name: val('pp_bank_name'), bank_account_title: val('pp_bank_title'),
      bank_account_number: val('pp_bank_number'), bank_iban: val('pp_bank_iban'),
      payment_instructions: val('pp_instructions'), updated_by: session.user.id, updated_at: new Date().toISOString()
    };
    if (!payload.jazzcash_number && !payload.easypaisa_number && !payload.bank_account_number && !payload.bank_iban) {
      return show('Enter at least one receiving account number or IBAN before saving.');
    }
    const button = event.currentTarget.querySelector('button[type="submit"]');
    button.disabled = true; show('Saving payment account details…');
    const { error } = await db.from('platform_payment_settings').upsert(payload, { onConflict: 'id' });
    button.disabled = false;
    if (error) return show(error.message);
    show('Payment account details saved.');
  }

  function esc(value) { return String(value ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c])); }
  async function load() {
    rows.innerHTML = '<tr><td colspan="6" class="empty">Loading applications…</td></tr>'; show('');
    const { data, error } = await db.from('isp_signup_requests').select('id,user_id,business_name,requested_slug,status,created_at,rejection_note').order('created_at', { ascending: false });
    if (error) { rows.innerHTML = '<tr><td colspan="6" class="empty">Could not load applications.</td></tr>'; return show(error.message); }
    const items = data || [];
    document.getElementById('pendingCount').textContent = items.filter(x => x.status === 'pending').length;
    document.getElementById('approvedCount').textContent = items.filter(x => x.status === 'approved').length;
    document.getElementById('rejectedCount').textContent = items.filter(x => x.status === 'rejected').length;
    if (!items.length) { rows.innerHTML = '<tr><td colspan="6" class="empty">No applications yet.</td></tr>'; return; }
    rows.innerHTML = items.map(x => '<tr><td><strong>'+esc(x.business_name)+'</strong><small>'+esc(x.id.slice(0,8))+'</small></td><td>'+esc(x.requested_slug)+'</td><td>'+esc(x.user_id.slice(0,8))+'…</td><td>'+new Date(x.created_at).toLocaleDateString()+'</td><td><span class="badge '+(x.status==='approved'?'green':x.status==='rejected'?'red':'amber')+'">'+esc(x.status)+'</span></td><td class="acts">'+(x.status==='pending'?'<button class="btn primary sm" data-approve="'+esc(x.id)+'">Approve</button> <button class="btn danger sm" data-reject="'+esc(x.id)+'">Reject</button>':'—')+'</td></tr>').join('');
    rows.querySelectorAll('[data-approve]').forEach(b => b.addEventListener('click', () => review(b.dataset.approve, 'approve')));
    rows.querySelectorAll('[data-reject]').forEach(b => b.addEventListener('click', () => review(b.dataset.reject, 'reject')));
  }
  async function loadSubscriptionPayments() {
    const target = document.getElementById('subscriptionPaymentRows');
    target.innerHTML = '<tr><td colspan="9" class="empty">Loading payment requests…</td></tr>';
    const { data, error } = await db.from('isp_subscription_payments').select('id,organization_id,plan_id,amount,currency,billing_interval,payment_method,transaction_reference,status,created_at').order('created_at', { ascending: false }).limit(200);
    if (error) { target.innerHTML = '<tr><td colspan="9" class="empty">Could not load payment requests.</td></tr>'; show(error.message); return; }
    const items = data || [];
    const ids = [...new Set(items.map(x => x.plan_id).filter(Boolean))];
    let planNames = {};
    if (ids.length) {
      const { data: plans, error: planError } = await db.from('subscription_plans').select('id,name').in('id', ids);
      if (planError) { target.innerHTML = '<tr><td colspan="9" class="empty">Could not load plan names.</td></tr>'; show(planError.message); return; }
      (plans || []).forEach(p => planNames[p.id] = p.name);
    }
    if (!items.length) { target.innerHTML = '<tr><td colspan="9" class="empty">No subscription payment requests yet.</td></tr>'; return; }
    const money = n => 'Rs. ' + Number(n || 0).toLocaleString('en-PK', {maximumFractionDigits:0});
    target.innerHTML = items.map(x => '<tr><td>'+esc(x.organization_id.slice(0,8))+'…</td><td>'+esc(planNames[x.plan_id] || 'Plan unavailable')+'</td><td>'+money(x.amount)+' '+esc(x.currency)+'</td><td>'+esc(x.billing_interval)+'</td><td>'+esc(x.payment_method.replace('_',' '))+'</td><td>'+esc(x.transaction_reference)+'</td><td>'+new Date(x.created_at).toLocaleDateString()+'</td><td><span class="badge '+(x.status==='approved'?'green':x.status==='rejected'?'red':'amber')+'">'+esc(x.status)+'</span></td><td class="acts">'+(x.status==='pending'?'<button class="btn primary sm" data-payment-approve="'+esc(x.id)+'">Approve</button> <button class="btn danger sm" data-payment-reject="'+esc(x.id)+'">Reject</button>':'—')+'</td></tr>').join('');
    target.querySelectorAll('[data-payment-approve]').forEach(b => b.addEventListener('click', () => reviewSubscriptionPayment(b.dataset.paymentApprove, 'approve')));
    target.querySelectorAll('[data-payment-reject]').forEach(b => b.addEventListener('click', () => reviewSubscriptionPayment(b.dataset.paymentReject, 'reject')));
  }
  async function reviewSubscriptionPayment(id, decision) {
    const note = prompt(decision === 'approve' ? 'Optional admin note (leave blank if none):' : 'Reason for rejecting this payment:');
    if (note === null) return;
    if (!confirm(decision === 'approve' ? 'Approve this payment? The ISP subscription will become active.' : 'Reject this payment request?')) return;
    show('Reviewing subscription payment…');
    const { error } = await db.rpc('review_isp_subscription_payment', { p_payment_id: id, p_decision: decision, p_admin_note: note.trim() || null });
    if (error) return show(error.message);
    show('Subscription payment '+decision+'d.');
    await loadSubscriptionPayments();
  }
  async function review(id, decision) {
    let note = null;
    if (decision === 'reject') { note = prompt('Optional reason for rejection:'); if (note === null) return; }
    if (!confirm(decision === 'approve' ? 'Approve this ISP owner? This creates an organization and admin access.' : 'Reject this ISP application?')) return;
    show('Processing…');
    const { error } = await db.rpc('review_isp_signup_request', { p_request_id: id, p_decision: decision, p_rejection_note: note });
    if (error) return show(error.message);
    show('Application '+decision+'d.'); await load();
  }
  await load();
  await loadSubscriptionPayments();
  await loadPlatformPaymentSettings();
})();