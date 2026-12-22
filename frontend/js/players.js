// Jogadores: lista com busca e filtros; cadastro e edição para o administrador.
import {$, h, icon, api, session, mountShell, avatar, levelBadge, positionBadge, stateView, errorView,
  skeleton, toast, openModal, button, iconButton, getMe} from './ui.js';

const filters = {q: '', position: 'all', status: 'active', sort: 'xp'};
let players = [], stats = new Map(), admin = false;

mountShell();

/* ---------- Lista ---------- */
// O back ainda aceita http://, mas a página só carrega imagens https:// (CSP). Fotos antigas precisam ser trocadas.
const isInsecurePhoto = url => /^http:\/\//i.test(url || '');

function statsOf(p) { return stats.get(p.id) || {xp: 0, goals: 0, games: 0, level: 'Bronze'}; }

/** Jogadores que passam pela busca e pelos filtros. */
function visiblePlayers() {
  const q = filters.q.toLowerCase();
  const sorters = {
    xp: (a, b) => statsOf(b).xp - statsOf(a).xp || a.nickname.localeCompare(b.nickname),
    goals: (a, b) => statsOf(b).goals - statsOf(a).goals || a.nickname.localeCompare(b.nickname),
    name: (a, b) => a.nickname.localeCompare(b.nickname)
  };
  return players
    .filter(p => (p.name + ' ' + p.nickname).toLowerCase().includes(q))
    .filter(p => filters.position === 'all' || p.position === filters.position)
    .filter(p => filters.status === 'all' || p.active === (filters.status === 'active'))
    .sort(sorters[filters.sort]);
}

function playerCard(p, me) {
  const s = statsOf(p);
  const sub = admin && p.name !== p.nickname ? p.name : null;
  return h('li', {class: `card player-card${p.active ? '' : ' is-inactive'}${p.id === me ? ' is-me' : ''}`},
    h('a', {class: 'player-link', href: `/profile.html?id=${p.id}`, 'aria-label': `Ver perfil de ${p.nickname}`}),
    avatar(p, 'lg'),
    h('div', {class: 'row-main'},
      h('span', {class: 'row-title', text: p.nickname}),
      sub ? h('span', {class: 'row-sub', text: sub}) : null,
      h('div', {class: 'player-meta'}, positionBadge(p.position), levelBadge(s.level),
        p.active ? null : h('span', {class: 'badge badge-loss', text: 'Inativo'}),
        p.id === me ? h('span', {class: 'badge badge-accent', text: 'Você'}) : null,
        admin && isInsecurePhoto(p.photo) ? h('span', {class: 'badge badge-draw', title: 'Edite o jogador e troque a URL por https://'}, icon('alert'), 'Trocar foto') : null)),
    h('div', {class: 'player-numbers'},
      h('div', {}, h('strong', {text: String(s.xp)}), h('span', {text: 'XP'})),
      h('div', {}, h('strong', {text: String(s.goals)}), h('span', {text: 'Gols'}))),
    admin ? iconButton('edit', `Editar ${p.nickname}`, () => openForm(p)) : null);
}

function render() {
  const list = $('list'), rows = visiblePlayers();
  $('count').textContent = `${rows.length} de ${players.length} jogadores`;
  if (!players.length) {
    list.replaceChildren(stateView({iconName: 'users', title: 'Nenhum jogador cadastrado',
      text: admin ? 'Cadastre o primeiro jogador para começar a montar os times.' : 'O administrador ainda não cadastrou o elenco.',
      action: admin ? button('Cadastrar jogador', () => openForm(), {variant: 'btn-primary', iconName: 'plus'}) : null}));
    return;
  }
  if (!rows.length) {
    list.replaceChildren(stateView({iconName: 'search', title: 'Nenhum jogador encontrado', text: 'Ajuste a busca ou os filtros.',
      action: button('Limpar filtros', clearFilters, {variant: 'btn-ghost'})}));
    return;
  }
  const me = getMe();
  list.replaceChildren(h('ul', {class: 'list player-grid'}, rows.map(p => playerCard(p, me))));
}

function clearFilters() {
  Object.assign(filters, {q: '', position: 'all', status: 'all'});
  $('search').value = '';
  $('position').value = 'all';
  syncStatusChips();
  render();
}

function syncStatusChips() {
  for (const chip of document.querySelectorAll('[data-status]')) chip.setAttribute('aria-pressed', String(chip.dataset.status === filters.status));
}

/** Carrega jogadores e números do ranking. */
async function load() {
  const list = $('list');
  list.setAttribute('aria-busy', 'true');
  list.replaceChildren(skeleton(6));
  try {
    const [rows, ranking] = await Promise.all([api('players'), api('rankings?period=all').catch(() => ({players: []}))]);
    players = rows;
    stats = new Map(ranking.players.map(r => [r.id, r]));
    render();
  } catch (e) {
    list.replaceChildren(errorView(e.message, load));
  } finally {
    list.removeAttribute('aria-busy');
  }
}

/* ---------- Formulário ---------- */
const RULES = {
  name: v => !v.trim() ? 'Informe o nome completo.' : v.trim().length > 100 ? 'Use no máximo 100 caracteres.' : '',
  nickname: v => !v.trim() ? 'Informe o apelido.' : v.trim().length > 60 ? 'Use no máximo 60 caracteres.' : '',
  photo: v => {
    if (!v.trim()) return '';
    if (isInsecurePhoto(v.trim())) return 'Fotos com http:// não aparecem no app. Troque por um endereço https:// ou apague o campo.';
    try { return new URL(v.trim()).protocol === 'https:' ? '' : 'O endereço da foto precisa começar com https://'; }
    catch { return 'Informe um endereço válido, como https://site.com/foto.jpg'; }
  }
};

function field(name, label, attrs = {}, hint = '') {
  const id = 'f-' + name;
  const input = h('input', {id, name, class: 'input', 'aria-describedby': `${id}-error${hint ? ` ${id}-hint` : ''}`, ...attrs});
  return h('div', {class: 'field'},
    h('label', {for: id, text: label}),
    input,
    hint ? h('span', {id: `${id}-hint`, class: 'field-hint', text: hint}) : null,
    h('span', {id: `${id}-error`, class: 'field-error', 'aria-live': 'polite'}));
}

function validate(input) {
  const message = RULES[input.name]?.(input.value) || '';
  input.setAttribute('aria-invalid', String(Boolean(message)));
  $(input.id + '-error').textContent = message;
  return !message;
}

function positionPicker(value) {
  const option = (val, text, iconName) => h('label', {},
    h('input', {type: 'radio', name: 'position', value: val, checked: value === val}),
    h('span', {}, icon(iconName), ' ', text));
  return h('fieldset', {class: 'field fieldset-reset'},
    h('legend', {class: 'field-label', text: 'Posição'}),
    h('div', {class: 'segmented'}, option('linha', 'Linha', 'ball'), option('goleiro', 'Goleiro', 'shield')));
}

/** Abre o formulário de cadastro (ou de edição, se receber um jogador). */
function openForm(player = null) {
  const form = h('form', {id: 'playerForm', class: 'form-grid', novalidate: true},
    h('div', {class: 'form-grid cols-2'},
      field('name', 'Nome completo', {required: true, maxlength: 100, autocomplete: 'off', value: player?.name || ''}),
      field('nickname', 'Apelido', {required: true, maxlength: 60, autocomplete: 'off', value: player?.nickname || ''}, 'É o nome mostrado no placar e no ranking.')),
    positionPicker(player?.position || 'linha'),
    field('photo', 'URL da foto (opcional)', {type: 'url', inputmode: 'url', placeholder: 'https://', value: player?.photo || ''}),
    h('label', {class: 'switch'}, 'Jogador ativo', h('input', {type: 'checkbox', name: 'active', role: 'switch', checked: player ? player.active : true})));
  const submit = h('button', {type: 'submit', form: 'playerForm', class: 'btn btn-primary'}, icon('check'), 'Salvar jogador');
  const dialog = openModal({
    title: player ? `Editar ${player.nickname}` : 'Novo jogador',
    body: form,
    actions: [button('Cancelar', () => dialog.close(), {variant: 'btn-ghost'}), submit],
    onClose: () => { if (location.hash === '#novo') history.replaceState(null, '', location.pathname); }
  });
  const inputs = [...form.querySelectorAll('input[name="name"], input[name="nickname"], input[name="photo"]')];
  for (const input of inputs) {
    input.addEventListener('blur', () => { input.dataset.touched = '1'; validate(input); });
    input.addEventListener('input', () => { if (input.dataset.touched) validate(input); });
  }
  form.addEventListener('submit', e => { e.preventDefault(); save(form, inputs, submit, player, dialog); });
  const photo = form.elements.photo;
  if (isInsecurePhoto(photo.value)) {
    photo.dataset.touched = '1';
    validate(photo);
    photo.focus();
    return;
  }
  inputs[0].focus();
}

/** Valida e envia o cadastro ou a edição do jogador. */
async function save(form, inputs, submit, player, dialog) {
  const valid = inputs.map(input => { input.dataset.touched = '1'; return validate(input); });
  if (valid.includes(false)) { inputs[valid.indexOf(false)].focus(); return; }
  const data = Object.fromEntries(new FormData(form));
  const body = {name: data.name.trim(), nickname: data.nickname.trim(), position: data.position,
    photo: data.photo.trim() || null, active: form.elements.active.checked};
  submit.disabled = true;
  try {
    await api('players' + (player ? '/' + player.id : ''), {method: player ? 'PUT' : 'POST', data: body});
    dialog.close();
    toast(player ? 'Jogador atualizado' : 'Jogador cadastrado');
    await load();
  } catch (e) {
    toast(e.status === 401 ? 'Sessão expirada. Entre novamente.' : e.message, 'error');
  } finally {
    submit.disabled = false;
  }
}

/* ---------- Eventos ---------- */
$('search').addEventListener('input', e => { filters.q = e.target.value.trim(); render(); });
$('position').addEventListener('change', e => { filters.position = e.target.value; render(); });
$('sort').addEventListener('change', e => { filters.sort = e.target.value; render(); });
for (const chip of document.querySelectorAll('[data-status]')) {
  chip.addEventListener('click', () => { filters.status = chip.dataset.status; syncStatusChips(); render(); });
}
$('newPlayer').addEventListener('click', () => openForm());

(async () => {
  admin = await session();
  $('newPlayer').hidden = !admin;
  await load();
  if (admin && location.hash === '#novo') openForm();
})();
