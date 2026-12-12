(() => {
  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.register('/sw.js', {updateViaCache: 'none'}).catch(() => {});
  }
  const install = document.getElementById('installApp');
  if (install) {
    window.addEventListener('beforeinstallprompt', event => {
      event.preventDefault();
      install.hidden = false;
      install.onclick = () => {
        install.hidden = true;
        event.prompt();
      };
    });
    window.addEventListener('appinstalled', () => { install.hidden = true; });
  }

  const toggle = document.getElementById('expandBoard');
  if (!toggle) return;
  const board = document.getElementById('board');
  function expand(active) {
    document.body.classList.toggle('expanded', active);
    toggle.setAttribute('aria-pressed', String(active));
    toggle.textContent = active ? 'Voltar à quadra' : 'Ampliar placar';
    if (!board.hidden) toggle.scrollIntoView({block: 'nearest'});
  }
  toggle.onclick = () => expand(!document.body.classList.contains('expanded'));
  document.addEventListener('keydown', event => {
    if (event.key === 'Escape' && document.body.classList.contains('expanded')) {
      expand(false);
      toggle.focus();
    }
  });
  new MutationObserver(() => {
    if (board.hidden) expand(false);
  }).observe(board, {attributes: true, attributeFilter: ['hidden']});
})();
