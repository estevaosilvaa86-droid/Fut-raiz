"""Regras da noite e da partida, sem banco nem HTTP.

As funções recebem o dicionário da noite (d), a partida atual (m), o payload do comando (p)
e o horário do comando (at, em segundos), e alteram d no lugar.
"""

import copy
import random

LINE_PLAYERS = 5
TEAM_SIZE = LINE_PLAYERS + 1
MIN_KEEPERS = 2
MATCH_SECONDS = 420  # tempo único de 7 minutos
GOALS_TO_WIN = 2
RED_CARD_SECONDS = 120  # punição do vermelho, em tempo de jogo
VOTE_SECONDS = 2 * 3600  # votação do melhor da noite fica aberta 2 h depois de encerrar
MAX_PRESENT = 100
MAX_MATCHES = 200
MAX_ID = 2147483647
PRIVATE_KEYS = ('_receipts', '_last_at')  # controle interno, fora das respostas


class RuleError(Exception):
    """Regra violada: vira resposta 409 com a mensagem."""


def fail(message):
    raise RuleError(message)


# ---------- Relógio e placar ----------


def elapsed(m, at):
    running = max(0, at - m['since']) if m['status'] == 'running' else 0
    return min(MATCH_SECONDS, m['elapsed'] + running)


def finish(m, reason, at):
    m['elapsed'] = elapsed(m, at)
    m['since'] = None
    m['status'] = 'finished'
    m['reason'] = reason


def score(m):
    return [sum(e['team'] == team for e in m['events']) for team in m['teams']]


def public_view(d):
    return {k: v for k, v in d.items() if k not in PRIVATE_KEYS}


def current_match(d):
    return d['matches'][-1] if d['matches'] else None


def reconcile(d, at):
    """Encerra por tempo a partida que passou dos 7 minutos. Devolve True se encerrou."""
    m = current_match(d)
    if m and m['status'] == 'running' and elapsed(m, at) >= MATCH_SECONDS:
        finish(m, 'time', at)
        return True
    return False


def project(d, at):
    """Cópia da noite como ela está agora: a partida que passou dos 7 minutos aparece encerrada.

    O fim só é gravado quando chega o comando expire (ou o próximo comando), porque comandos
    da fila offline com horário anterior ainda podem chegar. Até lá, a partida vem com
    provisional=True, e o resultado dela deve ser mostrado como provisório.
    """
    view = copy.deepcopy(d)
    if reconcile(view, at):
        current_match(view)['provisional'] = True
    return view


def members(d):
    return {t['id']: t['players'] for t in d['teams']}


def red_card_ends(m):
    """Segundo de jogo em que acaba a punição de cada vermelho, por índice do cartão.

    Derivado dos gols (e não gravado) para que desfazer ou corrigir um gol recalcule sozinho.
    Cada gol sofrido encerra na hora a punição de quem, no time, tem menos tempo restante.
    """
    cards = m.get('cards', [])
    ends = {i: c['second'] + RED_CARD_SECONDS for i, c in enumerate(cards) if c['color'] == 'red'}
    for e in sorted(m['events'], key=lambda e: e['second']):
        active = [i for i in ends if cards[i]['team'] != e['team'] and cards[i]['second'] <= e['second'] < ends[i]]
        if active:
            ends[min(active, key=ends.get)] = e['second']
    return ends


def expelled(m, second):
    """Jogadores cumprindo punição de vermelho neste segundo de jogo (o cartão continua registrado)."""
    cards = m.get('cards', [])
    return {cards[i]['player'] for i, end in red_card_ends(m).items() if second < end}


# ---------- Nova noite ----------


def check_presence(ids):
    valid = (
        isinstance(ids, list)
        and len(ids) <= MAX_PRESENT
        and all(type(i) is int and 1 <= i <= MAX_ID for i in ids)
        and len(set(ids)) == len(ids)
    )
    if not valid:
        fail('Presença inválida')


def check_roster(roster, requested):
    if len(roster) != len(requested):
        fail('Selecione apenas jogadores ativos')
    keepers = sum(x['position'] == 'goleiro' for x in roster)
    line = sum(x['position'] == 'linha' for x in roster)
    if keepers < MIN_KEEPERS or line < MIN_KEEPERS * LINE_PLAYERS:
        fail('Selecione pelo menos 2 goleiros e 10 jogadores de linha')


def new_night(roster, date):
    """Documento inicial de uma noite: elenco presente, ainda sem times nem partidas."""
    return {'date': date, 'players': roster, 'teams': [], 'queue': [], 'matches': [], 'closed': False, 'version': 1}


# ---------- Ações da noite ----------


def draw_teams(roster):
    """Sorteia times de 1 goleiro + 5 de linha; quem sobra fica de fora."""
    keepers = [i for i, x in roster.items() if x['position'] == 'goleiro']
    line = [i for i, x in roster.items() if x['position'] == 'linha']
    random.shuffle(keepers)
    random.shuffle(line)
    count = min(len(keepers), len(line) // LINE_PLAYERS)
    return [[keepers[i], *line[i * LINE_PLAYERS : (i + 1) * LINE_PLAYERS]] for i in range(count)]


def check_groups(groups, roster):
    if not isinstance(groups, list) or len(groups) < 2:
        fail('São necessários dois times completos')
    used = set()
    for group in groups:
        valid = (
            isinstance(group, list)
            and len(group) == TEAM_SIZE
            and all(type(i) is int and i in roster and i not in used for i in group)
            and len(set(group)) == TEAM_SIZE
        )
        if not valid:
            fail('Escalação inválida ou repetida')
        positions = [roster[i]['position'] for i in group]
        if positions.count('goleiro') != 1 or positions.count('linha') != LINE_PLAYERS:
            fail('Cada time precisa de 1 goleiro e 5 jogadores de linha')
        used.update(group)


def set_teams(d, m, p, at):
    """Define os times (escolhidos pelo admin ou sorteados) e coloca todos na fila."""
    if m:
        fail('Times já utilizados')
    roster = {x['id']: x for x in d['players']}
    groups = p.get('groups')
    if groups is None:
        groups = draw_teams(roster)
    check_groups(groups, roster)
    d['teams'] = [{'id': i + 1, 'name': f'Time {i + 1}', 'players': g} for i, g in enumerate(groups)]
    d['queue'] = [t['id'] for t in d['teams']]


def next_match(d, m, p, at):
    """Cria a próxima partida com dois times da fila; os demais continuam esperando."""
    if m and m['status'] != 'finished':
        fail('Encerre a partida atual')
    pair = p.get('teams')
    available = d['queue'] + (m['teams'] if m else [])
    valid = (
        isinstance(pair, list) and len(pair) == 2 and pair[0] != pair[1] and all(type(i) is int and i in available for i in pair)
    )
    if not valid:
        fail('Escolha dois times diferentes')
    if len(d['matches']) >= MAX_MATCHES:
        fail('Limite de partidas por noite atingido')
    d['matches'].append(
        {'teams': pair, 'events': [], 'cards': [], 'status': 'ready', 'elapsed': 0, 'since': None, 'reason': None}
    )
    d['queue'] = [i for i in available if i not in pair]


def close_night(d, m, p, at):
    """Encerra a noite; depois disso, só a correção do histórico muda algo."""
    if m and m['status'] != 'finished':
        fail('Encerre a partida primeiro')
    d['closed'] = True
    d['vote_until'] = at + VOTE_SECONDS


# ---------- Relógio da partida ----------


def start(d, m, p, at):
    if m['status'] != 'ready':
        fail('Estado inválido')
    m['status'] = 'running'
    m['since'] = at


def resume(d, m, p, at):
    if m['status'] != 'paused':
        fail('Estado inválido')
    m['status'] = 'running'
    m['since'] = at


def pause(d, m, p, at):
    if m['status'] != 'running':
        fail('Partida não está em andamento')
    m['elapsed'] = elapsed(m, at)
    m['since'] = None
    m['status'] = 'paused'


def expire(d, m, p, at):
    """Confirma o fim por tempo, que reconcile() já aplicou."""
    if m['status'] != 'finished' or m['reason'] != 'time':
        fail('Tempo ainda não encerrado')


def end(d, m, p, at):
    if m['status'] not in ('running', 'paused'):
        fail('Estado inválido')
    finish(m, 'manual', at)


# ---------- Gols ----------


def check_goal_players(d, m, team, author, assist, own):
    """Autor do time certo (ou do adversário, se gol contra) e assistência de outro colega."""
    squads = members(d)
    other = next(i for i in m['teams'] if i != team)
    bad_author = author not in squads[other if own else team]
    bad_assist = assist is not None and (own or assist == author or assist not in squads[team])
    if bad_author or bad_assist:
        fail('Autor ou assistência inválidos')


def settle_score(m, previous_status, at):
    """Dois gols encerram a partida; desfazer um deles reabre a partida pausada."""
    top = max(score(m))
    if top > GOALS_TO_WIN:
        fail('Placar excede dois gols')
    if top == GOALS_TO_WIN:
        finish(m, 'goals', at)
    elif previous_status == 'finished' and m['reason'] == 'goals':
        m['status'] = 'paused'
        m['reason'] = None


def goal_from_payload(d, m, p):
    team, author, assist, own = p.get('team'), p.get('author'), p.get('assist'), p.get('own', False)
    valid = (
        type(team) is int
        and team in m['teams']
        and type(author) is int
        and type(own) is bool
        and (assist is None or type(assist) is int)
    )
    if not valid:
        fail('Gol inválido')
    check_goal_players(d, m, team, author, assist, own)
    return {'team': team, 'author': author, 'assist': assist, 'own': own}


def event_index(m, p):
    index = p.get('index', len(m['events']) - 1)
    if type(index) is not int or not 0 <= index < len(m['events']):
        fail('Lance inexistente')
    return index


def goal(d, m, p, at):
    """Registra um gol no segundo atual. Jogador cumprindo punição de vermelho não participa."""
    status = m['status']
    if status != 'running':
        fail('Inicie ou retome a partida')
    event = goal_from_payload(d, m, p)
    if {event['author'], event['assist']} & expelled(m, int(elapsed(m, at))):
        fail('Jogador expulso não participa do lance')
    m['events'].append({**event, 'second': int(elapsed(m, at))})
    settle_score(m, status, at)


def edit_goal(d, m, p, at):
    status = m['status']
    index = event_index(m, p)
    event = goal_from_payload(d, m, p)
    m['events'][index] = {**event, 'second': m['events'][index]['second']}
    settle_score(m, status, at)


def undo_goal(d, m, p, at):
    status = m['status']
    index = event_index(m, p)
    removed = m['events'].pop(index)
    settle_score(m, status, at)
    return {**p, 'removed': removed}


# ---------- Cartões ----------


def card(d, m, p, at):
    """Registra cartão. Segundo amarelo vira vermelho; o vermelho começa a punição de 2 minutos."""
    if m['status'] not in ('running', 'paused'):
        fail('Inicie a partida para dar cartão')
    team, player, color = p.get('team'), p.get('player'), p.get('color')
    valid = (
        type(team) is int
        and team in m['teams']
        and type(player) is int
        and player in members(d)[team]
        and color in ('yellow', 'red')
    )
    if not valid:
        fail('Cartão inválido')
    if player in expelled(m, int(elapsed(m, at))):
        fail('Jogador já expulso')
    cards = m.setdefault('cards', [])
    second_yellow = color == 'yellow' and any(c['player'] == player and c['color'] == 'yellow' for c in cards)
    color = 'red' if second_yellow else color
    cards.append({'team': team, 'player': player, 'color': color, 'second_yellow': second_yellow, 'second': int(elapsed(m, at))})
    return {**p, 'recorded': color}


def uncard(d, m, p, at):
    """Remove um cartão dado por engano (fica na auditoria)."""
    cards = m.get('cards', [])
    index = p.get('index')
    if type(index) is not int or not 0 <= index < len(cards):
        fail('Cartão inexistente')
    return {**p, 'removed': cards.pop(index)}


# ---------- Despacho ----------

NIGHT_ACTIONS = {'teams': set_teams, 'next': next_match, 'close': close_night}
MATCH_ACTIONS = {
    'start': start,
    'resume': resume,
    'pause': pause,
    'expire': expire,
    'end': end,
    'goal': goal,
    'edit': edit_goal,
    'undo': undo_goal,
    'card': card,
    'uncard': uncard,
}


def apply(d, action, p, at):
    """Aplica a ação à noite já reconciliada e devolve o payload para a auditoria."""
    m = current_match(d)
    if action in NIGHT_ACTIONS:
        return NIGHT_ACTIONS[action](d, m, p, at) or p
    if not m:
        fail('Crie uma partida')
    return MATCH_ACTIONS[action](d, m, p, at) or p


# ---------- Correção do histórico ----------


def correct_history(d, change):
    """Corrige um gol ou apaga uma partida de noite encerrada."""
    if not 0 <= change.match < len(d['matches']):
        fail('Partida inexistente')
    m = d['matches'][change.match]
    if m['status'] != 'finished':
        fail('Partida não encerrada')
    before = copy.deepcopy(m)
    if change.action == 'delete':
        d['matches'].pop(change.match)
        return before
    events = m['events']
    if change.action != 'goal' and (change.index is None or not 0 <= change.index < len(events)):
        fail('Lance inexistente')
    if change.action == 'undo':
        events.pop(change.index)
    else:
        if change.team not in m['teams']:
            fail('Time inválido')
        check_goal_players(d, m, change.team, change.author, change.assist, change.own)
        second = int(m['elapsed']) if change.action == 'goal' else events[change.index]['second']
        event = {'team': change.team, 'author': change.author, 'assist': change.assist, 'own': change.own, 'second': second}
        if change.action == 'goal':
            events.append(event)
        else:
            events[change.index] = event
    if max(score(m)) > GOALS_TO_WIN:
        fail('Placar excede dois gols')
    m['reason'] = corrected_reason(m)
    return before


def corrected_reason(m):
    """Motivo do fim após a correção: dois gols decidem; sem eles, tempo ou encerramento manual se mantêm."""
    if max(score(m)) == GOALS_TO_WIN:
        return 'goals'
    return 'manual' if m['reason'] == 'goals' else m['reason']


# ---------- Integridade do documento ----------


def integrity_problems(d):
    """Lista referências quebradas no JSON da noite (jogadores, times, lances). Vazia se está íntegro."""
    roster = [x['id'] for x in d['players']]
    known = set(roster)
    problems = []
    if len(known) != len(roster):
        problems.append('jogador repetido no elenco')
    team_ids = {t['id'] for t in d['teams']}
    seen = set()
    for t in d['teams']:
        if set(t['players']) - known:
            problems.append(f'time {t["id"]} com jogador fora do elenco')
        if seen & set(t['players']):
            problems.append(f'time {t["id"]} repete jogador de outro time')
        seen |= set(t['players'])
    if set(d['queue']) - team_ids:
        problems.append('fila com time inexistente')
    for number, m in enumerate(d['matches'], 1):
        problems += match_problems(m, number, team_ids, known)
    return problems


def match_problems(m, number, team_ids, known):
    problems = []
    if len(set(m['teams'])) != 2 or set(m['teams']) - team_ids:
        problems.append(f'partida {number} com times inválidos')
    for e in m['events']:
        if e['team'] not in m['teams'] or e['author'] not in known or (e['assist'] is not None and e['assist'] not in known):
            problems.append(f'partida {number} com gol de jogador ou time inválido')
    for c in m.get('cards', []):
        if c['team'] not in m['teams'] or c['player'] not in known or c['color'] not in ('yellow', 'red'):
            problems.append(f'partida {number} com cartão inválido')
    return problems
