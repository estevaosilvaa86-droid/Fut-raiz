// Diálogos de gol (registrar ou corrigir) e de cartão, no mesmo <dialog> da página.
import {$, toast, teamColor} from '../ui.js';
import {elapsedSeconds, punished} from '../metrics.js';
import {btn, choiceGroup, el, iconBtn, msg} from './dom.js';
import {cmd} from './sync.js';
import {state, serverNow, team, teamIndex, playerName} from './state.js';

/** Jogadores cumprindo punição de vermelho agora (pelo relógio do servidor). */
const expelled = m => punished(m, Math.floor(elapsedSeconds(m, serverNow())));

function close() {
  const dialog = $('goalDialog');
  if (dialog.open) dialog.close();
}

function open(title) {
  state.editing = true;
  const box = $('goalform');
  box.replaceChildren();
  const head = el('div', '', box, 'modal-head');
  el('h2', title, head).id = 'goalTitle';
  iconBtn(head, 'x', 'Cancelar', close);
  return {box, body: el('div', '', box, 'modal-body')};
}

function confirm(box, label, onConfirm) {
  const actions = el('div', '', box, 'modal-actions');
  btn(actions, 'Cancelar', close);
  btn(actions, label, onConfirm, {variant: 'btn-primary', iconName: 'check'});
  $('goalDialog').showModal();
}

const teamChoices = m => m.teams.map(i => [i, team(i).name, teamColor(teamIndex(i))]);

/** Registrar gol (index null) ou corrigir o lance `index`: time, tipo, autor e assistência. */
export function goalDialog(teamId, index = null) {
  const m = state.night.matches.at(-1), old = index === null ? null : m.events[index];
  const out = index === null ? expelled(m) : new Set();
  const onCourt = id => team(id).players.filter(i => !out.has(i));
  const {box, body} = open(index === null ? 'Registrar gol' : 'Corrigir lance');
  const side = choiceGroup(body, 'Time beneficiado', teamChoices(m), teamId, {group: 'g-side', fallbackFirst: true});
  const kind = choiceGroup(body, 'Tipo', [['normal', 'Gol normal'], ['own', 'Gol contra']], old?.own ? 'own' : 'normal',
    {group: 'g-kind', segmented: true, fallbackFirst: true});
  const fields = el('div', '', body, 'form-grid');
  let author, assist;
  function people() {
    fields.replaceChildren();
    const id = Number(side.value), own = kind.value === 'own';
    const scorers = onCourt(own ? m.teams.find(i => i !== id) : id);
    author = choiceGroup(fields, own ? 'Quem fez contra' : 'Autor do gol', scorers.map(i => [i, playerName(i)]), old?.author, {group: 'g-author'});
    function assists() {
      assist?.remove();
      assist = null;
      if (own) return;
      const options = onCourt(id).filter(i => i !== Number(author.value)).map(i => [i, playerName(i)]);
      assist = choiceGroup(fields, 'Assistência', [['', 'Sem assistência'], ...options], old?.assist ?? '', {group: 'g-assist', fallbackFirst: true});
    }
    author.onchange = assists;
    assists();
  }
  side.onchange = kind.onchange = people;
  people();
  confirm(box, index === null ? 'Confirmar gol' : 'Salvar correção', () => {
    if (!author.value) { msg('Selecione o autor do gol'); toast('Selecione o autor do gol', 'error'); return; }
    const payload = {
      team: Number(side.value),
      author: Number(author.value),
      assist: assist?.value ? Number(assist.value) : null,
      own: kind.value === 'own',
      index
    };
    state.editing = false;
    close();
    cmd(index === null ? 'goal' : 'edit', payload);
  });
}

export function cardDialog() {
  const m = state.night.matches.at(-1), out = expelled(m);
  const {box, body} = open('Dar cartão');
  const color = choiceGroup(body, 'Cartão', [['yellow', 'Amarelo'], ['red', 'Vermelho']], 'yellow', {group: 'c-color', segmented: true});
  const side = choiceGroup(body, 'Time', teamChoices(m), m.teams[0], {group: 'c-side'});
  const fields = el('div', '', body, 'form-grid');
  let player;
  function people() {
    fields.replaceChildren();
    const warned = new Set((m.cards || []).filter(c => c.color === 'yellow').map(c => c.player));
    const ids = team(Number(side.value)).players.filter(i => !out.has(i));
    player = choiceGroup(fields, 'Jogador', ids.map(i => [i, playerName(i) + (warned.has(i) ? ' (tem amarelo)' : '')]), undefined, {group: 'c-player'});
  }
  side.onchange = people;
  people();
  el('p', 'Segundo amarelo vira vermelho. Vermelho tira o jogador por 2 minutos; se o time sofrer gol antes, a punição acaba na hora e ele volta.', body, 'field-hint');
  confirm(box, 'Confirmar cartão', () => {
    if (!player.value) { toast('Selecione o jogador', 'error'); return; }
    state.editing = false;
    close();
    cmd('card', {team: Number(side.value), player: Number(player.value), color: color.value});
  });
}
