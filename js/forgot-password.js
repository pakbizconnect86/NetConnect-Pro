const form = document.getElementById('forgotForm');
if (form) {
  const msg = document.getElementById('resetMsg');
  const show = (text, isError = false) => {
    msg.textContent = text;
    msg.hidden = !text;
    msg.style.background = isError ? '#2d1114' : '#10294a';
    msg.style.borderColor = isError ? '#7f1d1d' : '#285b91';
    msg.style.color = isError ? '#fca5a5' : '#dbeafe';
  };
  form.addEventListener('submit', async event => {
    event.preventDefault();
    if (!db) return show('Supabase is not configured.', true);
    const email = document.getElementById('email').value.trim();
    if (!email) return show('Enter your account email.', true);
    const button = document.getElementById('sendBtn');
    button.disabled = true;
    button.textContent = 'Sending…';
    show('');
    try {
      const redirectTo = new URL('reset-password.html', location.href).href;
      const { error } = await db.auth.resetPasswordForEmail(email, { redirectTo });
      if (error) throw error;
      show('If an account exists for this email, a password reset link has been sent. Check your inbox and Spam folder.');
      button.textContent = 'Email requested';
    } catch (error) {
      show(error.message || 'Could not send the reset email. Please try again later.', true);
      button.disabled = false;
      button.textContent = 'Send reset link';
    }
  });
}