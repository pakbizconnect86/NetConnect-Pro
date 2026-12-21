/* Authentication: session guard, admin check, login and logout */
async function getProfile(userId) {
  const { data, error } = await db.from('profiles').select('*').eq('id', userId).maybeSingle();
  if (error) throw error;
  return data;
}

// Returns the session for a signed-in admin, otherwise redirects to the login page.
async function requireAuth() {
  try {
    const { data: { session } } = await db.auth.getSession();
    if (!session) { location.replace('login.html'); return null; }
    const profile = await getProfile(session.user.id);
    if (!profile || profile.role !== 'admin' || !profile.organization_id) {
      location.replace('apply.html');
      return null;
    }
    return session;
  } catch (e) {
    toast(errMsg(e), 'error');
    return null;
  }
}

async function signOut() {
  await db.auth.signOut();
  location.replace('login.html');
}

if (db) {
  db.auth.onAuthStateChange(event => {
    if (event === 'SIGNED_OUT' && !location.pathname.endsWith('login.html')) location.replace('login.html');
  });
}

// Login page
const loginForm = document.getElementById('loginForm');
if (loginForm) {
  const msg = document.getElementById('loginMsg');
  const showMsg = t => { msg.textContent = t; msg.hidden = !t; };
  if (!db) {
    showMsg('Setup needed: add your Supabase URL and anon key in js/supabase.js (see README).');
  } else {
    if (new URLSearchParams(location.search).has('denied')) showMsg('This account does not have admin access.');
    db.auth.getSession().then(async ({ data: { session } }) => { if (session) { try { const p = await getProfile(session.user.id); location.replace(p && p.role === 'admin' && p.organization_id ? 'index.html' : 'apply.html'); } catch (_) { showMsg('Could not load your account profile.'); } } });
  }
  loginForm.addEventListener('submit', async e => {
    e.preventDefault();
    if (!db) return;
    const email = document.getElementById('email').value.trim();
    const password = document.getElementById('password').value;
    if (!email || !password) { showMsg('Enter your email and password.'); return; }
    showMsg('');
    const btn = document.getElementById('loginBtn');
    btn.disabled = true; btn.textContent = 'Signing in…';
    try {
      const { data, error } = await db.auth.signInWithPassword({ email, password });
      if (error) throw error;
      const profile = await getProfile(data.user.id);
      if (!profile || profile.role !== 'admin' || !profile.organization_id) {
        location.replace('apply.html');
        return;
      }
      location.replace('index.html');
    } catch (err) {
      showMsg(errMsg(err));
      btn.disabled = false; btn.textContent = 'Sign in';
    }
  });
}
