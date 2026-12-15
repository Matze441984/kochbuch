const $ = (id) => document.getElementById(id);
const loginForm = $('login-form');
const setupForm = $('setup-form');
const errorBox = $('error');

function showError(msg) {
  errorBox.textContent = msg;
  errorBox.hidden = !msg;
}

async function call(path, body) {
  let res;
  try {
    res = await fetch(path, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'kochbuch' },
      body: JSON.stringify(body),
      credentials: 'same-origin',
    });
  } catch {
    throw new Error('Keine Verbindung zum Server. Bist du online?');
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || 'Das hat nicht geklappt.');
  return data;
}

async function submit(form, path, build) {
  showError('');
  const btn = form.querySelector('button[type=submit]');
  btn.disabled = true;
  try {
    await call(path, build(new FormData(form)));
    location.replace('/');
  } catch (e) {
    showError(e.message);
    btn.disabled = false;
  }
}

loginForm.addEventListener('submit', (ev) => {
  ev.preventDefault();
  submit(loginForm, '/api/login', (fd) => ({
    username: fd.get('username'), password: fd.get('password'), remember: fd.get('remember') === 'on',
  }));
});

setupForm.addEventListener('submit', (ev) => {
  ev.preventDefault();
  submit(setupForm, '/api/setup', (fd) => ({
    token: fd.get('token'), username: fd.get('username'), displayName: fd.get('displayName'), password: fd.get('password'),
  }));
});

(async () => {
  try {
    const res = await fetch('/api/status', { credentials: 'same-origin' });
    const { needsSetup } = await res.json();
    if (needsSetup) {
      $('lead').textContent = 'Willkommen! Lege jetzt den ersten Administrator an.';
      loginForm.hidden = true;
      setupForm.hidden = false;
    }
  } catch { /* offline: Anmeldeformular bleibt */ }
})();
