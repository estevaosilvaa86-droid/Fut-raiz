// Administração do histórico: corrigir gols, excluir partidas, exportar e zerar a temporada.
import {$, h, api, session, clearSession, mountShell, toast, confirmDialog, button, iconButton, stateView,
  errorView, skeleton, fmtDate} from './ui.js';

let nights = [], busy = false;

mountShell();

function select(parent, label, options, value) {
  const s = h('select', {class: 'select'}, options.map(([v, t]) => h('option', {value: v, text: t})));
  if (value !== null && value !== undefined) s.value = value;
  parent.append(h('label', {class: 'field'}, h('span', {class: 'field-label', text: label}), s));
  return s;
}

/** Carrega todas as noites para edição. */
async function load() {
  nights = await api('nights');
  render();
  $('panel').hidden = false;
}

/** Executa uma correção, avisa o resultado e recarrega a lista. */
async function run(fn, success = 'Histórico atualizado') {
  if (busy) return;
  busy = true;
  try {
    await fn();
    await load();
    toast(success);
  } catch (e) {
    if (e.status === 401) { clearSession(); showGate(); }
    toast(e.message, 'error');
  } finally {
    busy = false;
  }
}

/** Formulário para corrigir um gol de uma noite encerrada. */
function editor(box, night, match, index, change) {
  const team = id => night.teams.find(t => t.id === id);
  const name = id => night.players.find(p => p.id === id)?.name || 'Jogador';
  box.replaceChildren();
  const old = match.events[index];
  const side = select(box, 'Time beneficiado', match.teams.map(id => [id, team(id).name]), old?.team);
  const kind = select(box, 'Tipo', [['normal', 'Normal'], ['own', 'Contra']], old?.own ? 'own' : 'normal');
  const fields = h('div', {class: 'form-grid'});
  box.append(fields);
  let author, assist;
  function choices() {
    fields.replaceChildren();
    const id = Number(side.value), own = kind.value === 'own';
    author = select(fields, 'Autor', team(own ? match.teams.find(x => x !== id) : id).players.map(x => [x, name(x)]), old?.author);
    function assists() {
      assist?.closest('label').remove();
      assist = null;
      if (!own) assist = select(fields, 'Assistência', [['', 'Sem assistência'], ...team(id).players.filter(x => x !== Number(author.value)).map(x => [x, name(x)])], old?.assist ?? '');
    }
    author.onchange = assists;
    assists();
  }
  side.onchange = kind.onchange = choices;
  choices();
  box.append(h('div', {class: 'admin-actions'},
    button('Salvar lance', () => change(old ? 'edit' : 'goal', {index: old ? index : null, team: Number(side.value),
      author: Number(author.value), assist: assist?.value ? Number(assist.value) : null, own: kind.value === 'own'}), {variant: 'btn-primary', iconName: 'check'}),
    button('Cancelar', () => box.replaceChildren(), {variant: 'btn-ghost'})));
  box.scrollIntoView({block: 'nearest'});
}

function matchBlock(night, match, i) {
  const team = id => night.teams.find(t => t.id === id);
  const name = id => night.players.find(p => p.id === id)?.name || 'Jogador';
  const change = (action, extra = {}) => run(() => api('admin/history/' + night.id, {method: 'POST', data: {version: night.version, match: i, action, ...extra}}));
  const editable = night.closed && match.status === 'finished';
  const box = h('div', {class: 'admin-editor'});
  const title = `Partida ${i + 1}: ${match.teams.map(id => team(id).name + ' ' + match.events.filter(e => e.team === id).length).join(' × ')}`;
  return h('div', {class: 'admin-match'},
    h('h3', {text: title}),
    match.events.length ? null : h('p', {class: 'muted', text: 'Sem gols.'}),
    match.events.map((e, j) => h('div', {class: 'admin-event'},
      h('p', {text: name(e.author) + (e.own ? ' (contra)' : e.assist ? ' • assistência: ' + name(e.assist) : '')}),
      editable ? iconButton('edit', 'Editar lance', () => editor(box, night, match, j, change)) : null,
      editable ? iconButton('trash', 'Remover gol', async () => {
        if (await confirmDialog({title: 'Remover este gol?', message: 'O gol sai do placar e das estatísticas.', confirmText: 'Remover', danger: true})) change('undo', {index: j});
      }, 'danger') : null)),
    box,
    editable ? h('div', {class: 'admin-actions'},
      button('Adicionar gol', () => editor(box, night, match, -1, change), {variant: 'btn-ghost', iconName: 'plus'}),
      button('Excluir partida', async () => {
        if (await confirmDialog({title: 'Excluir esta partida?', message: 'A partida e todas as suas estatísticas serão apagadas.', confirmText: 'Excluir partida', danger: true})) change('delete');
      }, {variant: 'btn-danger', iconName: 'trash'})) : null);
}

function render() {
  const root = $('nights');
  if (!nights.length) {
    root.replaceChildren(stateView({iconName: 'history', title: 'Nenhuma noite registrada', text: 'As noites aparecem aqui depois de encerradas.'}));
    return;
  }
  root.replaceChildren(...nights.map(n => h('section', {class: 'card stack'},
    h('div', {class: 'card-head'},
      h('h2', {text: fmtDate(n.date, {weekday: 'short', day: '2-digit', month: 'short', year: 'numeric'})}),
      h('span', {class: n.closed ? 'badge' : 'badge badge-live', text: n.closed ? 'Encerrada' : 'Aberta'})),
    n.mvp?.open ? button('Encerrar votação do melhor da noite', () => run(() => api(`admin/vote/${n.id}/close`, {method: 'POST'}), 'Votação encerrada'), {variant: 'btn-ghost', iconName: 'crown'}) : null,
    n.matches.length ? n.matches.map((m, i) => matchBlock(n, m, i)) : h('p', {class: 'muted', text: 'Nenhuma partida.'}))));
}

/** Tela para quem não está logado como admin. */
function showGate() {
  $('panel').hidden = true;
  $('gate').replaceChildren(stateView({iconName: 'lock', title: 'Acesso restrito', text: 'Entre como administrador para corrigir o histórico.',
    action: h('a', {class: 'btn btn-primary', href: '/login.html'}, 'Entrar')}));
}

$('reload').onclick = () => run(async () => {});
$('backup').onclick = () => {
  const url = URL.createObjectURL(new Blob([JSON.stringify(nights, null, 2)], {type: 'application/json'}));
  const a = h('a', {href: url, download: 'futraiz-historico.json'});
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  toast('Backup exportado');
};
$('confirmReset').oninput = e => { $('reset').disabled = e.target.value !== 'ZERAR'; };
$('reset').onclick = async () => {
  if ($('confirmReset').value !== 'ZERAR') return;
  const ok = await confirmDialog({title: 'Zerar toda a temporada?', message: 'Backup completo realizado e dispositivos sincronizados? Todo o histórico será excluído.', confirmText: 'Zerar tudo', danger: true});
  if (!ok) return;
  run(async () => {
    await api('admin/reset', {method: 'POST', data: {confirmation: 'ZERAR', versions: Object.fromEntries(nights.map(n => [String(n.id), n.version]))}});
    $('confirmReset').value = '';
    $('reset').disabled = true;
  }, 'Temporada zerada');
};

(async () => {
  $('gate').replaceChildren(skeleton(3, 'card'));
  try {
    if (!await session()) { showGate(); return; }
    await load();
    $('gate').replaceChildren();
  } catch (e) {
    $('gate').replaceChildren(errorView(e.message, () => location.reload()));
  } finally {
    $('gate').removeAttribute('aria-busy');
  }
})();
