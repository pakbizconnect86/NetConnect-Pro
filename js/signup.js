const signupForm = document.getElementById('signupForm');
if (signupForm) {
  const msg = document.getElementById('signupMsg');
  const show = value => { msg.textContent = value; msg.hidden = !value; };
  const slugify = value => value.toLowerCase().trim().replace(/[^a-z0-9-]+/g, '-').replace(/-+/g, '-').replace(/^-|-$/g, '').slice(0, 40);
  const slug = document.getElementById('slug');
  document.getElementById('businessName').addEventListener('input', e => { if (!slug.dataset.edited) slug.value = slugify(e.target.value); });
  slug.addEventListener('input', () => { slug.dataset.edited = '1'; slug.value = slugify(slug.value); });
  signupForm.addEventListener('submit', async e => {
    e.preventDefault();
    if (!db) return show('Supabase is not configured.');
    const fullName = document.getElementById('ownerName').value.trim();
    const businessName = document.getElementById('businessName').value.trim();
    const requestedSlug = slugify(slug.value);
    const email = document.getElementById('signupEmail').value.trim();
    const password = document.getElementById('signupPassword').value;
    if (!fullName || businessName.length < 2 || requestedSlug.length < 3 || password.length < 8) return show('Please complete every field correctly.');
    const btn = document.getElementById('signupBtn'); btn.disabled = true; btn.textContent = 'Creating account…'; show('');
    try {
      const { data, error } = await db.auth.signUp({ email, password, options: { data: { full_name: fullName } } });
      if (error) throw error;
      if (!data.session) {
        show('Account created. Check your email to confirm it, then sign in and open the ISP application page to submit your business for approval.');
        btn.textContent = 'Account created'; return;
      }
      const { error: appError } = await db.rpc('submit_isp_signup_request', { p_business_name: businessName, p_requested_slug: requestedSlug });
      if (appError) throw appError;
      location.replace('apply.html?submitted=1');
    } catch (error) {
      show(error.message || 'Could not create the account.'); btn.disabled = false; btn.textContent = 'Create owner account';
    }
  });
}