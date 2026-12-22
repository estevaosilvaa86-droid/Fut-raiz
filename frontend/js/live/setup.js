// Antes da bola rolar: presença, montagem dos times, escolha da próxima partida e encerramento da noite.
import {h, icon, toast, confirmDialog, reducedMotion, avatar, teamColor} from '../ui.js';
import {btn, cardHead, el, msg, select} from './dom.js';
import {cmd} from './sync.js';
import {state, rerender} from './state.js';

const LINE_PER_TEAM = 5;

export async function closeNight() {
  const ok = await confirmDialog({
    title: 'Encerrar a noite?',
    message: 'Depois de encerrada, a noite vai para o histórico e não recebe novas partidas.',
    confirmText: 'Encerrar noite',
    danger: true
  });
  if (ok) cmd('close');
}

export function chooseMatch(parent) {
  const {night} = state;
  const box = el('div', '', parent, 'match-picker');
  el('h3', 'Escolha os times da próxima partida', box);
  const row = el('div', '', box, 'match-picker-row');
  const choices = [['', 'Selecione'], ...night.teams.map(t => [t.id, t.name])];
  const first = select(row, 'Primeiro time', choices);
  el('span', '×', row, 'versus');
  const second = select(row, 'Adversário', choices);
  const prepare = btn(box, night.matches.length ? 'Preparar próxima partida' : 'Preparar primeira partida',
    () => cmd('next', {teams: [Number(first.value), Number(second.value)]}), {variant: 'btn-primary btn-lg btn-block', iconName: 'play'});
  function update() {
    for (const [field, other] of [[first, second], [second, first]]) {
      for (const option of field.options) option.disabled = !!option.value && option.value === other.value;
    }
    prepare.disabled = !first.value || !second.value || first.value === second.value;
  }
  first.onchange = second.onchange = update;
  update();
}

/** Nenhuma noite aberta: o admin marca os presentes; o visitante vê o convite para entrar. */
export function renderNewNight(setup) {
  cardHead(setup, 'Nova noite');
  if (!state.csrf) {
    el('p', 'Nenhuma noite em andamento. Entre como administrador para iniciar.', setup, 'muted');
    setup.append(h('a', {class: 'btn btn-primary', href: '/login.html'}, icon('login'), 'Entrar'));
    return;
  }
  const active = state.players.filter(p => p.active);
  el('p', 'Marque quem está presente. Cada time tem 1 goleiro e 5 jogadores de linha; são necessários pelo menos 2 times completos.', setup, 'muted');
  if (!active.length) {
    setup.append(h('a', {class: 'btn btn-primary', href: '/players.html#novo'}, icon('plus'), 'Cadastrar jogadores'));
    return;
  }
  const summary = el('p', '', setup, 'presence-summary');
  summary.setAttribute('aria-live', 'polite');
  const tools = el('div', '', setup, 'admin-actions');
  const grid = el('div', '', setup, 'presence-grid');
  for (const p of active) {
    const l = el('label', '', grid, 'presence');
    const c = el('input', '', l);
    c.type = 'checkbox';
    c.value = p.id;
    l.append(avatar(p, 'sm'));
    const text = el('span', '', l, 'presence-name');
    el('b', p.nickname, text);
    el('small', p.position === 'goleiro' ? 'Goleiro' : 'Linha', text);
  }
  const checked = () => [...grid.querySelectorAll('input:checked')].map(x => Number(x.value));
  const update = () => {
    const chosen = checked().map(id => active.find(p => p.id === id));
    const keepers = chosen.filter(p => p.position === 'goleiro').length, field = chosen.length - keepers;
    const teams = Math.min(keepers, Math.floor(field / LINE_PER_TEAM));
    summary.textContent = `${chosen.length} presentes · ${keepers} goleiros · ${field} de linha → ${teams} ${teams === 1 ? 'time completo' : 'times completos'}`;
    summary.dataset.ok = String(teams >= 2);
  };
  const markAll = on => { for (const c of grid.querySelectorAll('input')) c.checked = on; update(); };
  grid.onchange = update;
  btn(tools, 'Marcar todos', () => markAll(true), {variant: 'btn-ghost'});
  btn(tools, 'Limpar', () => markAll(false), {variant: 'btn-ghost'});
  update();
  btn(setup, 'Confirmar presença', () => cmd('create', {players: checked()}), {variant: 'btn-primary btn-lg btn-block', iconName: 'check'})
    .classList.add('sticky-action');
}

function renderManualTeams(setup) {
  const {players} = state.night;
  const count = Math.min(
    players.filter(p => p.position === 'goleiro').length,
    Math.floor(players.filter(p => p.position === 'linha').length / LINE_PER_TEAM)
  );
  if (count < 2) {
    msg('São necessários pelo menos 2 goleiros e 10 jogadores de linha');
    toast('São necessários pelo menos 2 goleiros e 10 jogadores de linha', 'error');
    return;
  }
  state.editing = true;
  const box = setup.querySelector('.manual-teams') || el('div', '', setup, 'manual-teams');
  box.replaceChildren();
  const byPosition = position => players.filter(p => p.position === position).map(p => [p.id, p.name + ' • ' + p.position]);
  const groups = [];
  for (let i = 0; i < count; i++) {
    const card = el('fieldset', '', box, 'manual-team fieldset-reset');
    const legend = el('legend', '', card, 'field-label');
    legend.append(h('span', {class: 'team-swatch', style: {'--team': teamColor(i)}}), ` Time ${i + 1}`);
    groups.push(Array.from({length: LINE_PER_TEAM + 1}, (_, j) => select(
      card,
      j === 0 ? 'Goleiro' : `Linha ${j}`,
      [['', 'Selecione'], ...byPosition(j === 0 ? 'goleiro' : 'linha')]
    )));
  }
  const actions = el('div', '', box, 'admin-actions');
  btn(actions, 'Salvar times', async () => {
    const raw = groups.map(g => g.map(s => Number(s.value)));
    const flat = raw.flat();
    if (flat.some(id => !id) || new Set(flat).size !== flat.length) {
      msg('Selecione todos os jogadores sem repetir');
      toast('Selecione todos os jogadores sem repetir', 'error');
      return;
    }
    state.editing = false;
    await cmd('teams', {groups: raw});
  }, {variant: 'btn-primary', iconName: 'check'});
  btn(actions, 'Cancelar', () => { state.editing = false; rerender(); });
  box.scrollIntoView({block: 'start', behavior: reducedMotion() ? 'auto' : 'smooth'});
}

/** Noite aberta sem partida: sortear ou montar os times e escolher o primeiro jogo. */
export function renderNightSetup(setup) {
  const {night} = state;
  cardHead(setup, 'Noite de futsal', h('span', {class: 'badge', text: `${night.players.length} presentes • ${night.teams.length} times`}));
  if (!state.csrf) {
    el('p', 'Aguardando o administrador montar os times.', setup, 'muted');
    return;
  }
  const tools = el('div', '', setup, 'admin-actions');
  btn(tools, 'Sortear times', () => cmd('teams'), {variant: 'btn-primary', iconName: 'shuffle'});
  btn(tools, 'Montar manualmente', () => renderManualTeams(setup), {iconName: 'edit'});
  if (night.teams.length >= 2) chooseMatch(setup);
  btn(setup, 'Encerrar noite', closeNight, {variant: 'btn-danger btn-block', iconName: 'flag'});
}
