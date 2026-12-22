// Votação do melhor da noite: abre pelo link /vote.html?night=ID; um voto por celular (cookie do servidor).
import {$, h, icon, api, toast, mountShell, stateView, errorView, skeleton, fmtDate, avatar, confirmDialog} from './ui.js';

const nightId = Number(new URLSearchParams(location.search).get('night'));
const hour = seconds => new Date(seconds * 1000).toLocaleTimeString('pt-BR', {hour: '2-digit', minute: '2-digit'});

mountShell();

function winnersText(v) {
  const names = v.winners.map(id => v.candidates.find(c => c.id === id)?.name || 'Jogador');
  return names.length ? names.join(', ') : 'Ninguém votou nesta noite';
}

function candidateRow(c, v) {
  const pick = async () => {
    if (!await confirmDialog({title: 'Confirmar voto', message: `Votar em ${c.name} como melhor da noite? Não dá para mudar depois.`, confirmText: 'Votar'})) return;
    try {
      render(await api(`nights/${nightId}/vote`, {method: 'POST', data: {player: c.id}}));
      toast('Voto registrado');
    } catch (e) {
      toast(e.message, 'error');
      load();
    }
  };
  return h('li', {}, h('button', {class: 'row', type: 'button', style: {width: '100%', 'text-align': 'left'}, onclick: pick},
    avatar(c), h('div', {class: 'row-main'}, h('span', {class: 'row-title', text: c.name}),
      h('span', {class: 'row-sub', text: c.position === 'goleiro' ? 'Goleiro' : 'Linha'})), icon('chevron-right')));
}

function render(v) {
  $('summary').textContent = fmtDate(v.date, {weekday: 'long', day: '2-digit', month: 'long'});
  if (!v.open) {
    $('vote').replaceChildren(stateView({iconName: 'crown', title: winnersText(v), text: `Votação encerrada · ${v.total} ${v.total === 1 ? 'voto' : 'votos'}`}));
    return;
  }
  const status = v.voted
    ? `Seu voto foi registrado. O resultado sai às ${hour(v.until)}.`
    : `Escolha quem jogou melhor. Votação aberta até ${hour(v.until)}.`;
  $('vote').replaceChildren(h('p', {class: 'muted', text: status}),
    ...(v.voted ? [] : [h('ul', {class: 'list'}, v.candidates.map(c => candidateRow(c, v)))]));
}

async function load() {
  const root = $('vote');
  root.setAttribute('aria-busy', 'true');
  root.replaceChildren(skeleton(6));
  try {
    if (!nightId) throw Error('Link de votação inválido');
    render(await api(`nights/${nightId}/vote`));
  } catch (e) {
    root.replaceChildren(errorView(e.message, load));
  } finally {
    root.removeAttribute('aria-busy');
  }
}

load();
