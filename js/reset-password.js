const form = document.getElementById('newPasswordForm');
if (form) {
  const msg = document.getElementById('newPasswordMsg');
  const show = (text, isError = false) => {
    msg.textContent = text;
    msg.hidden = !text;
    msg.style.background = isError ? '#2d1114' : '#10294a';
    msg.style.borderColor = isError ? '#7f1d1d' : '#285b91';
    msg.style.color = isError ? '#fca5a5' : '#dbeafe';
  };
  let recoveryReady = false;
  (async () => {
    try {
      const hash = new URLSearchParams(location.hash.slice(1));
      const accessToken = hash.get('access_token');
      const refreshToken = hash.get('refresh_token');
      if (accessToken && refreshToken && hash.get('type') === 'recovery') {
        const { error } = await db.auth.setSession({ access_token: accessToken, refresh_token: refreshToken });
        if (error) throw error;
        history.replaceState(null, '', location.pathname + location.search);
      } else {
        const { data, error } = await db.auth.getSession();
        if (error) throw error;
        if (!data.session) throw new Error('This reset link is invalid or expired. Request a new one.');
      }
      recoveryReady = true;
    } catch (error) {
      show(error.message || 'This reset link is invalid or expired. Request a new one.', true);
      form.querySelector('button').disabled = true;
    }
  })();
  form.addEventListener('submit', async event => {
    event.preventDefault();
    if (!db || !recoveryReady) return show('Open the latest password reset link from your email first.', true);
    const password = document.getElementById('newPassword').value;
    const confirm = document.getElementById('confirmPassword').value;
    if (password.length < 8) return show('Password must be at least 8 characters.', true);
    if (password !== confirm) return show('The passwords do not match.', true);
    const button = document.getElementById('savePasswordBtn');
    button.disabled = true;
    button.textContent = 'Updating…';
    try {
      const { error } = await db.auth.updateUser({ password });
      if (error) throw error;
      await db.auth.signOut();
      show('Password updated successfully. You can now sign in with your new password.');
      button.textContent = 'Password updated';
      form.reset();
    } catch (error) {
      show(error.message || 'Could not update the password.', true);
      button.disabled = false;
      button.textContent = 'Update password';
    }
  });
}