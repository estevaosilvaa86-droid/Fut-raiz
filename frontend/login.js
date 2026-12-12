'use strict';

const form = document.getElementById('loginForm');
const username = document.getElementById('username');
const password = document.getElementById('password');
const togglePassword = document.getElementById('togglePassword');
const submit = document.getElementById('submitLogin');
const message = document.getElementById('loginMessage');
const visitor = document.querySelector('.visitor-action');
const welcomeKey = 'futraiz-welcome-pending';

function requestWelcome() {
  try { sessionStorage.setItem(welcomeKey, '1'); } catch {}
}

function setMessage(text, state = 'error') {
  message.dataset.state = state;
  message.textContent = text;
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
  password.focus();
});

visitor.addEventListener('click', requestWelcome);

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
      body: JSON.stringify({username:user, password:secret}),
      cache: 'no-store'
    });
    let payload = {};
    try { payload = await response.json(); } catch {}

    if (!response.ok) {
      const detail = typeof payload.detail === 'string' ? payload.detail : 'Não foi possível autenticar.';
      setMessage(detail);
      return;
    }

    requestWelcome();
    setMessage('Login realizado. Redirecionando...', 'ok');
    window.location.replace('/#boas-vindas');
  } catch {
    setMessage('Não foi possível conectar ao servidor.');
  } finally {
    setBusy(false);
  }
});

(async () => {
  try {
    const response = await fetch('/api/me', {cache:'no-store'});
    if (response.ok) window.location.replace('/');
  } catch {
    setMessage('Não foi possível verificar sua sessão.');
  }
})();
