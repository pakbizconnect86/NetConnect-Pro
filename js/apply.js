(async function () {
  const msg = document.getElementById('applyMsg'), form = document.getElementById('applyForm'), status = document.getElementById('applyStatus');
  const show = value => { msg.textContent = value; msg.hidden = !value; };
  document.getElementById('logoutLink').addEventListener('click', async e => { e.preventDefault(); await db.auth.signOut(); location.replace('login.html'); });
  if (!db) return show('Supabase is not configured.');
  const { data: { session } } = await db.auth.getSession();
  if (!session) { location.replace('login.html?next=apply'); return; }
  const { data: profile, error: profileError } = await db.from('profiles').select('organization_id,role').eq('id', session.user.id).maybeSingle();
  if (profileError) return show(profileError.message);
  if (profile && profile.organization_id) { status.hidden = false; status.textContent = 'Your ISP organization is active. Sign in to open your dashboard.'; form.hidden = true; return; }
  const { data: existing, error } = await db.from('isp_signup_requests').select('business_name,requested_slug,status,rejection_note').eq('user_id', session.user.id).maybeSingle();
  if (error) return show(error.message);
  if (existing && existing.status === 'pending') {
    form.hidden = true; status.hidden = false; status.innerHTML = '<strong>Application under review</strong><p>' + escapeText(existing.business_name) + ' · ' + escapeText(existing.requested_slug) + '</p><p>We will update the application status after platform review.</p>'; return;
  }
  if (existing && existing.status === 'rejected') {
    status.hidden = false; status.textContent = 'Previous application was not approved. You may update the details and submit again. ' + (existing.rejection_note || '');
    document.getElementById('applyBusiness').value = existing.business_name;
    document.getElementById('applySlug').value = existing.requested_slug;
  }
  form.addEventListener('submit', async e => {
    e.preventDefault();
    const business = document.getElementById('applyBusiness').value.trim();
    const webId = document.getElementById('applySlug').value.trim().toLowerCase();
    if (business.length < 2 || !/^[a-z0-9]([a-z0-9-]{1,38}[a-z0-9])$/.test(webId)) return show('Enter a valid business name and a 3–40 character web ID.');
    const btn = document.getElementById('applyBtn'); btn.disabled = true; btn.textContent = 'Submitting…'; show('');
    const { error: submitError } = await db.rpc('submit_isp_signup_request', { p_business_name: business, p_requested_slug: webId });
    if (submitError) { show(submitError.message); btn.disabled = false; btn.textContent = 'Submit for approval'; return; }
    form.hidden = true; status.hidden = false; status.textContent = 'Your ISP application has been submitted and is pending platform approval.';
  });
  function escapeText(value) { return String(value || '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c])); }
})();