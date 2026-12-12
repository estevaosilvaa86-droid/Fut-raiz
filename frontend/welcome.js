(() => {
  const button = document.getElementById('welcomeSound');
  const preference = 'futraiz-welcome-muted';
  const played = 'futraiz-welcome-played';
  const onHome = !!document.querySelector('.page-index');
  let enabled = true, heard = false, pending = false;
  try { enabled = localStorage.getItem(preference) !== '1'; } catch {}
  try { heard = sessionStorage.getItem(played) === '1'; } catch {}

  const sound = new Audio();
  sound.preload = 'none';
  sound.src = '/assets/boas-vindas.wav';
  sound.volume = 0.72;

  function update() {
    button.textContent = enabled ? 'Som de entrada ligado' : 'Som de entrada desligado';
    button.setAttribute('aria-pressed', String(enabled));
  }

  async function welcome() {
    if (!enabled || heard || pending || !onHome) return;
    pending = true;
    try {
      await sound.play();
    } catch (error) {
      if (error.name === 'NotAllowedError' && enabled) {
        document.addEventListener('click', retry);
      }
    } finally {
      pending = false;
    }
  }

  function retry(event) {
    if (event.target.closest('a, #welcomeSound, #logout')) return;
    document.removeEventListener('click', retry);
    welcome();
  }

  sound.addEventListener('playing', () => {
    heard = true;
    try { sessionStorage.setItem(played, '1'); } catch {}
  });
  button.addEventListener('click', () => {
    enabled = !enabled;
    try { localStorage.setItem(preference, enabled ? '0' : '1'); } catch {}
    update();
    document.removeEventListener('click', retry);
    if (enabled) welcome();
    else sound.pause();
  });
  update();
  welcome();
})();
