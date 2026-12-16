// Login do administrador.
import {themeButton} from './ui.js';

const form = document.getElementById('loginForm');
const username = document.getElementById('username');
const password = document.getElementById('password');
const togglePassword = document.getElementById('togglePassword');
const submit = document.getElementById('submitLogin');
const message = document.getElementById('loginMessage');

document.getElementById('themeSlot').append(themeButton());

function setMessage(text) {
  message.textContent = text;
  for (const input of [username, password]) input.setAttribute('aria-invalid', String(Boolean(text) && !input.value.trim()));
}

function setBusy(busy) {
  submit.disabled = busy;
  submit.textContent = busy ? 'Entrando...' : 'Entrar';
}

togglePassword.addEventListener('click', () => {
  const visible = password.type === 'text';
  password.type = visible ? 'password' : 'text';
  togglePassword.setAttribute('aria-pressed', String(!visible));
  togglePassword.setAttribute('aria-label', visible ? 'Mostrar senha' : 'Ocultar senha');
  togglePassword.querySelector('use').setAttribute('href', `/assets/icons.svg#${visible ? 'eye' : 'eye-off'}`);
  password.focus();
});

form.addEventListener('submit', async event => {
  event.preventDefault();
  setMessage('');

  const user = username.value.trim();
  const secret = password.value;
  if (!user || !secret) {
    setMessage('Informe usuário e senha.');
    (!user ? username : password).focus();
    return;
  }

  setBusy(true);
  try {
    const response = await fetch('/api/login', {
      method: 'POST',
      headers: {'Content-Type': 'application/json'},
      body: JSON.stringify({username: user, password: secret}),
      cache: 'no-store'
    });
    let payload = {};
    try { payload = await response.json(); } catch { /* resposta sem JSON */ }

    if (!response.ok) {
      setMessage(typeof payload.detail === 'string' ? payload.detail : 'Não foi possível autenticar.');
      return;
    }

    window.location.replace('/');
  } catch {
    setMessage('Não foi possível conectar ao servidor.');
  } finally {
    setBusy(false);
  }
});

(async () => {
  try {
    const response = await fetch('/api/me', {cache: 'no-store'});
    if (response.ok) window.location.replace('/');
  } catch {
    setMessage('Não foi possível verificar sua sessão.');
  }
})();
