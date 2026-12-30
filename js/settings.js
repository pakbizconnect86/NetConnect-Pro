/* Settings: tenant business details, logo upload, admin profile, change password */
let SESSION = null, LOGO_URL = null, ORG_ID = null;
const LOGO_TYPES = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp' };

async function loadSettings(session) {
  SESSION = session;
  const profile = await getProfile(session.user.id);
  ORG_ID = profile.organization_id || null;
  const s = await getSettings();
  $('#b_name').value = s.business_name || '';
  $('#b_phone').value = s.phone || '';
  $('#b_address').value = s.address || '';
  $('#b_easypaisa_name').value = s.easypaisa_account_name || '';
  $('#b_easypaisa_number').value = s.easypaisa_number || '';
  $('#b_raast_name').value = s.raast_account_name || '';
  $('#b_raast_id').value = s.raast_id || '';
  LOGO_URL = s.logo_url || null;
  showLogo(LOGO_URL);
  $('#p_name').value = profile.full_name || '';
  $('#p_email').value = session.user.email;
  const isPlatformAdmin = await loadPlatformAdminPanel(session.user.id);
  $('#p_role').value = isPlatformAdmin ? 'Platform Admin' : profile.role;
}

function showLogo(src) {
  const img = $('#b_preview');
  img.hidden = !src;
  if (src) img.src = src;
}

$('#b_logo').addEventListener('change', e => {
  const f = e.target.files[0];
  if (!f) return;
  if (!LOGO_TYPES[f.type]) {
    toast('Choose a PNG, JPG or WebP image.', 'error');
    e.target.value = '';
    return;
  }
  if (f.size > 1048576) {
    toast('The logo must be 1 MB or smaller.', 'error');
    e.target.value = '';
    return;
  }
  showLogo(URL.createObjectURL(f));
});

$('#bizForm').addEventListener('submit', async e => {
  e.preventDefault();
  const form = e.currentTarget;
  const name = $('#b_name').value.trim();
  if (!showErrors(form, name ? {} : { b_name: 'Enter your business name.' })) return;
  const file = $('#b_logo').files[0];
  const r = await run(async () => {
    let logo = LOGO_URL;
    if (file) {
      const fileName = `logo-${Date.now()}.${LOGO_TYPES[file.type]}`;
      const path = ORG_ID ? `${ORG_ID}/${fileName}` : fileName;
      const { error: uploadError } = await db.storage.from('logos').upload(path, file, {
        contentType: file.type,
        upsert: true
      });
      if (uploadError) throw uploadError;
      logo = db.storage.from('logos').getPublicUrl(path).data.publicUrl;
    }

    const row = {
      ...(ORG_ID ? { tenant_id: ORG_ID } : { id: 1 }),
      business_name: name,
      phone: $('#b_phone').value.trim() || null,
      address: $('#b_address').value.trim() || null,
      easypaisa_account_name: $('#b_easypaisa_name').value.trim() || null,
      easypaisa_number: $('#b_easypaisa_number').value.trim() || null,
      raast_account_name: $('#b_raast_name').value.trim() || null,
      raast_id: $('#b_raast_id').value.trim() || null,
      logo_url: logo,
      currency: 'PKR'
    };
    const { error } = await db.rpc('save_tenant_business_settings', {
      p_business_name: row.business_name,
      p_phone: row.phone,
      p_address: row.address,
      p_easypaisa_account_name: row.easypaisa_account_name,
      p_easypaisa_number: row.easypaisa_number,
      p_raast_account_name: row.raast_account_name,
      p_raast_id: row.raast_id,
      p_logo_url: row.logo_url
    });
    if (error) throw error;
    LOGO_URL = logo;
    _settings = null;
    _settingsTenantId = undefined;
  }, 'Business details saved');

  if (r.ok) {
    $('#b_logo').value = '';
    showLogo(LOGO_URL);
  }
});

$('#profileForm').addEventListener('submit', async e => {
  e.preventDefault();
  await run(async () => {
    const { error } = await db.from('profiles')
      .update({ full_name: $('#p_name').value.trim() })
      .eq('id', SESSION.user.id);
    if (error) throw error;
  }, 'Profile saved');
});

$('#pwForm').addEventListener('submit', async e => {
  e.preventDefault();
  const form = e.currentTarget;
  const pw = $('#w_new').value;
  const errs = {};
  if (pw.length < 8) errs.w_new = 'Use at least 8 characters.';
  if (pw !== $('#w_confirm').value) errs.w_confirm = 'The passwords do not match.';
  if (!showErrors(form, errs)) return;
  const r = await run(async () => {
    const { error } = await db.auth.updateUser({ password: pw });
    if (error) throw error;
  }, 'Password changed');
  if (r.ok) form.reset();
});

bootPage('settings.html', 'Settings', loadSettings);


/* Platform-owner controls are visible only to users in platform_admins. */
async function loadPlatformAdminPanel(userId) {
  const panel = $('#platformAdminPanel');
  const { data: access, error: accessError } = await db.from('platform_admins')
    .select('user_id').eq('user_id', userId).maybeSingle();
  if (accessError || !access) { panel.hidden = true; return false; }
  panel.hidden = false;
  $('#refreshIspRequests').onclick = loadIspRequests;
  $('#settingsIspRows').addEventListener('click', async e => {
    const button = e.target.closest('[data-isp-review]');
    if (!button) return;
    const decision = button.dataset.decision;
    let note = null;
    if (decision === 'reject') {
      note = prompt('Optional reason for rejecting this ISP:');
      if (note === null) return;
    }
    if (!confirm(decision === 'approve' ? 'Approve this ISP owner and create their ISP workspace?' : 'Reject this ISP application?')) return;
    const message = $('#settingsAdminMsg');
    message.hidden = false; message.textContent = 'Processing…';
    const { error } = await db.rpc('review_isp_signup_request', {
      p_request_id: button.dataset.ispReview,
      p_decision: decision,
      p_rejection_note: note
    });
    if (error) { message.textContent = error.message; return; }
    message.textContent = 'Application ' + (decision === 'approve' ? 'approved' : 'rejected') + '.';
    await loadIspRequests();
  });
  await loadIspRequests();
  return true;
}

async function loadIspRequests() {
  const rows = $('#settingsIspRows');
  const message = $('#settingsAdminMsg');
  message.hidden = true;
  rows.innerHTML = '<tr><td colspan="5" class="empty">Loading applications…</td></tr>';
  const { data, error } = await db.from('isp_signup_requests')
    .select('id,business_name,requested_slug,status,created_at')
    .order('created_at', { ascending: false });
  if (error) {
    rows.innerHTML = '<tr><td colspan="5" class="empty">Could not load applications.</td></tr>';
    message.hidden = false; message.textContent = error.message; return;
  }
  const items = data || [];
  $('#settingsPendingCount').textContent = items.filter(x => x.status === 'pending').length;
  $('#settingsApprovedCount').textContent = items.filter(x => x.status === 'approved').length;
  $('#settingsRejectedCount').textContent = items.filter(x => x.status === 'rejected').length;
  if (!items.length) {
    rows.innerHTML = '<tr><td colspan="5" class="empty">No ISP applications yet.</td></tr>'; return;
  }
  rows.innerHTML = items.map(x => {
    const actions = x.status === 'pending'
      ? '<button class="btn primary sm" data-isp-review="' + esc(x.id) + '" data-decision="approve">Approve</button> <button class="btn danger sm" data-isp-review="' + esc(x.id) + '" data-decision="reject">Reject</button>'
      : '—';
    const tone = x.status === 'approved' ? 'green' : x.status === 'rejected' ? 'red' : 'amber';
    return '<tr><td><strong>' + esc(x.business_name) + '</strong></td><td>' + esc(x.requested_slug) + '</td><td>' + fmtDate(x.created_at) + '</td><td><span class="badge ' + tone + '">' + esc(x.status) + '</span></td><td class="acts">' + actions + '</td></tr>';
  }).join('');
}
