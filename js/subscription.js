/* SaaS subscription page: manual payment requests */
let SUB_SESSION = null, SUB_ORG = null, SUB_ROW = null, SUB_PLANS = [], SELECTED_PLAN = null, SUB_HISTORY = [], SUB_PAYMENT_SETTINGS = null;
const subEsc = v => String(v ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const subMoney = n => 'Rs. ' + Number(n || 0).toLocaleString('en-PK', {maximumFractionDigits:0});
const subDate = v => v ? new Date(v).toLocaleDateString('en-PK',{day:'2-digit',month:'short',year:'numeric'}) : '—';
function subBadge(s) {
  const cls = s === 'approved' || s === 'active' || s === 'grandfathered' ? 'green' : s === 'rejected' || s === 'expired' ? 'red' : 'amber';
  return '<span class="badge '+cls+'">'+subEsc(s || 'unknown')+'</span>';
}
async function loadSubscription(session) {
  SUB_SESSION = session;
  const profile = await getProfile(session.user.id);
  SUB_ORG = profile.organization_id;
  if (!SUB_ORG) throw new Error('Your account is not linked to an ISP organization. Contact platform admin.');
  const [subResult, planResult] = await Promise.all([
    db.from('isp_subscriptions').select('*').eq('organization_id', SUB_ORG).maybeSingle(),
    db.from('subscription_plans').select('id,code,name,monthly_price,yearly_price,max_customers,is_active').eq('is_active',true).order('monthly_price')
  ]);
  if (subResult.error) throw subResult.error;
  if (planResult.error) throw planResult.error;
  SUB_ROW = subResult.data;
  SUB_PLANS = planResult.data || [];
  const paymentSettingsResult = await db.from('platform_payment_settings').select('*').eq('id',1).maybeSingle();
  if (paymentSettingsResult.error) throw paymentSettingsResult.error;
  SUB_PAYMENT_SETTINGS = paymentSettingsResult.data || null;
  renderCurrentSubscription();
  renderPlans();
  await loadPaymentHistory();
  $('#billingInterval').addEventListener('change', renderSelectedPrice);
  $('#paymentMethod').addEventListener('change', renderPaymentAccountDetails);
  renderPaymentAccountDetails();
  $('#refreshHistory').addEventListener('click', () => run(loadPaymentHistory));
  $('#paymentForm').addEventListener('submit', submitSubscriptionPayment);
}
function renderCurrentSubscription() {
  const status = SUB_ROW ? (SUB_ROW.grandfathered ? 'grandfathered' : SUB_ROW.status) : 'not configured';
  $('#subStatus').className = 'badge '+(status === 'active' || status === 'grandfathered' ? 'green' : status === 'expired' ? 'red' : 'amber');
  $('#subStatus').textContent = status;
  if (!SUB_ROW) { $('#currentSubscription').textContent = 'No subscription record was found. Please contact platform admin.'; return; }
  const plan = SUB_PLANS.find(p => p.id === SUB_ROW.plan_id);
  const details = [];
  if (plan) details.push('<strong>'+subEsc(plan.name)+'</strong>');
  if (SUB_ROW.trial_ends_at && SUB_ROW.status === 'trialing') details.push('Free trial ends '+subDate(SUB_ROW.trial_ends_at));
  if (SUB_ROW.current_period_end) details.push('Current period ends '+subDate(SUB_ROW.current_period_end));
  if (SUB_ROW.grandfathered) details.push('This account is on a grandfathered subscription and is not required to submit payment.');
  if (!details.length) details.push('Select a plan below to submit a payment request.');
  $('#currentSubscription').innerHTML = details.join(' · ');
}
function renderPlans() {
  const wrap = $('#planCards');
  if (!SUB_PLANS.length) { wrap.innerHTML = '<p class="empty">No active subscription plans are available.</p>'; return; }
  wrap.innerHTML = SUB_PLANS.map(p => '<button type="button" class="card plan-choice" data-plan="'+subEsc(p.id)+'" aria-pressed="'+(SELECTED_PLAN===p.id)+'" style="text-align:left;cursor:pointer;border-color:'+(SELECTED_PLAN===p.id?'var(--cyan)':'var(--line)')+'"><strong>'+subEsc(p.name)+'</strong><p class="muted">'+(p.max_customers ? Number(p.max_customers).toLocaleString('en-PK')+' customers maximum' : 'Unlimited customers')+'</p><p style="font-size:20px;font-weight:800;margin-top:10px">'+subMoney(p.monthly_price)+'<small class="muted"> / month</small></p><p class="muted">'+subMoney(p.yearly_price)+' / year</p></button>').join('');
  wrap.querySelectorAll('[data-plan]').forEach(b => b.addEventListener('click', () => {
    SELECTED_PLAN = b.dataset.plan; renderPlans(); renderSelectedPrice();
  }));
  renderSelectedPrice();
}
function renderPaymentAccountDetails() {
  const method = $('#paymentMethod').value;
  const fields = $('#paymentAccountFields');
  const message = $('#paymentAccountMessage');
  const s = SUB_PAYMENT_SETTINGS || {};
  let rows = [];
  if (method === 'jazzcash') {
    if (s.jazzcash_account_title) rows.push(['Account title', s.jazzcash_account_title]);
    if (s.jazzcash_number) rows.push(['JazzCash number', s.jazzcash_number]);
  } else if (method === 'easypaisa') {
    if (s.easypaisa_account_title) rows.push(['Account title', s.easypaisa_account_title]);
    if (s.easypaisa_number) rows.push(['Easypaisa number', s.easypaisa_number]);
  } else {
    if (s.bank_name) rows.push(['Bank', s.bank_name]);
    if (s.bank_account_title) rows.push(['Account title', s.bank_account_title]);
    if (s.bank_account_number) rows.push(['Account number', s.bank_account_number]);
    if (s.bank_iban) rows.push(['IBAN', s.bank_iban]);
  }
  message.textContent = rows.length ? 'Send payment only to the verified account details below.' : 'Payment details for this method have not been configured yet. Please contact platform admin before sending money.';
  fields.innerHTML = rows.map(([label,value]) => '<p style="margin:7px 0"><span class="muted">'+subEsc(label)+':</span> <strong>'+subEsc(value)+'</strong> <button type="button" class="btn ghost sm" data-copy-payment="'+subEsc(value)+'">Copy</button></p>').join('');
  if (s.payment_instructions) fields.innerHTML += '<p class="muted" style="margin-top:10px">'+subEsc(s.payment_instructions)+'</p>';
  fields.querySelectorAll('[data-copy-payment]').forEach(button => button.addEventListener('click', async () => {
    try { await navigator.clipboard.writeText(button.dataset.copyPayment); toast('Copied to clipboard.'); }
    catch (_) { toast('Copy is not available in this browser. Select and copy the account detail manually.', 'error'); }
  }));
}
function renderSelectedPrice() {
  const p = SUB_PLANS.find(x => x.id === SELECTED_PLAN);
  const interval = $('#billingInterval').value;
  $('#selectedPrice').textContent = p ? 'Selected: '+p.name+' · '+subMoney(interval === 'yearly' ? p.yearly_price : p.monthly_price)+' '+(interval === 'yearly' ? 'per year' : 'per month') : 'Select a plan to view its price.';
  $('#submitPayment').disabled = !p || !!(SUB_ROW && SUB_ROW.grandfathered);
  if (SUB_ROW && SUB_ROW.grandfathered) $('#submitPayment').textContent = 'Grandfathered account';
}
async function submitSubscriptionPayment(e) {
  e.preventDefault();
  const reference = $('#transactionReference').value.trim();
  if (!SELECTED_PLAN) return toast('Choose a subscription plan first.', 'error');
  if (reference.length < 3) return showErrors($('#paymentForm'), {transactionReference:'Enter a valid transaction reference.'});
  const plan = SUB_PLANS.find(p => p.id === SELECTED_PLAN);
  if (!plan || !SUB_ROW) return toast('Subscription or selected plan is unavailable.', 'error');
  if (SUB_ROW.grandfathered) return toast('This account is grandfathered and does not need payment.', 'error');
  const interval = $('#billingInterval').value;
  const amount = Number(interval === 'yearly' ? plan.yearly_price : plan.monthly_price);
  const btn = $('#submitPayment'); btn.disabled = true;
  const result = await run(async () => {
    const { error } = await db.from('isp_subscription_payments').insert({
      organization_id: SUB_ORG,
      subscription_id: SUB_ROW.id,
      plan_id: plan.id,
      amount,
      currency: 'PKR',
      billing_interval: interval,
      payment_method: $('#paymentMethod').value,
      transaction_reference: reference,
      status: 'pending',
      submitted_by: SUB_SESSION.user.id
    });
    if (error) throw error;
    $('#transactionReference').value = '';
    await loadPaymentHistory();
  }, 'Payment request submitted. Platform admin will review it.');
  btn.disabled = false;
}
async function loadPaymentHistory() {
  const { data, error } = await db.from('isp_subscription_payments').select('id,plan_id,amount,currency,billing_interval,payment_method,transaction_reference,status,admin_note,created_at').eq('organization_id',SUB_ORG).order('created_at',{ascending:false});
  if (error) throw error;
  SUB_HISTORY = data || [];
  const planIds = [...new Set(SUB_HISTORY.map(x => x.plan_id).filter(Boolean))];
  let names = {};
  if (planIds.length) {
    const { data: plans, error: planError } = await db.from('subscription_plans').select('id,name').in('id',planIds);
    if (planError) throw planError;
    (plans || []).forEach(p => names[p.id] = p.name);
  }
  $('#paymentHistory').innerHTML = SUB_HISTORY.length ? SUB_HISTORY.map(p => '<tr><td>'+subDate(p.created_at)+'</td><td>'+subEsc(names[p.plan_id] || 'Plan')+'</td><td>'+subMoney(p.amount)+' '+subEsc(p.currency)+'</td><td>'+subEsc(p.payment_method.replace('_',' '))+'</td><td>'+subEsc(p.transaction_reference)+'</td><td>'+subBadge(p.status)+'</td><td>'+subEsc(p.admin_note || '—')+'</td></tr>').join('') : '<tr><td colspan="7" class="empty">No payment requests submitted yet.</td></tr>';
}
bootPage('subscription.html','Subscription',loadSubscription);
