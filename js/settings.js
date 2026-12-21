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
  LOGO_URL = s.logo_url || null;
  showLogo(LOGO_URL);
  $('#p_name').value = profile.full_name || '';
  $('#p_email').value = session.user.email;
  $('#p_role').value = profile.role;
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
  if (!ORG_ID) {
    toast('Your account is not linked to an ISP organization yet. Complete ISP approval first.', 'error');
    return;
  }

  const file = $('#b_logo').files[0];
  const r = await run(async () => {
    let logo = LOGO_URL;
    if (file) {
      const fileName = `logo-${Date.now()}.${LOGO_TYPES[file.type]}`;
      const path = `${ORG_ID}/${fileName}`;
      const { error: uploadError } = await db.storage.from('logos').upload(path, file, {
        contentType: file.type,
        upsert: true
      });
      if (uploadError) throw uploadError;
      logo = db.storage.from('logos').getPublicUrl(path).data.publicUrl;
    }

    const row = {
      tenant_id: ORG_ID,
      business_name: name,
      phone: $('#b_phone').value.trim() || null,
      address: $('#b_address').value.trim() || null,
      logo_url: logo,
      currency: 'PKR'
    };
    const { error } = await db.from('business_settings').upsert(row, { onConflict: 'tenant_id' });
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
