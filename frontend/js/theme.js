// Aplica o tema salvo antes da primeira pintura, para a tela não piscar.
(() => {
  let theme = 'dark';
  try { theme = localStorage.getItem('futraiz-theme') === 'light' ? 'light' : 'dark'; } catch { /* armazenamento bloqueado: mantém o escuro */ }
  document.documentElement.dataset.theme = theme;
})();
