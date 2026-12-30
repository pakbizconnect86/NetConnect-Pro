(async function () {
  const msg = document.getElementById('platformMsg'), rows = document.getElementById('requestRows');
  const show = value => { msg.textContent = value; msg.hidden = !value; };
  if (!db) return show('Supabase is not configured.');
  const { data: { session } } = await db.auth.getSession();
  if (!session) { location.replace('login.html'); return; }
  const { data: isAdmin, error: accessError } = await db.rpc('is_platform_admin');
  if (accessError) return show('Could not verify Platform Admin access: ' + accessError.message);
  if (!isAdmin) { show('This signed-in account is not a Platform Admin.'); return; }
  document.getElementById('platformLogout').addEventListener('click', async () => { await db.auth.signOut(); location.replace('login.html'); });
  document.getElementById('refreshRequests').addEventListener('click', load);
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
})();