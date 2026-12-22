"""Estatísticas e XP. Nada disso é salvo: tudo é recalculado a partir dos lances das noites.

Assim, corrigir um gol no histórico já corrige ranking, nível e perfil.
"""

from datetime import datetime
from zoneinfo import ZoneInfo

LOCAL_TZ = ZoneInfo('America/Manaus')
XP_GOAL = 30
XP_ASSIST = 20
XP_WIN = 10
XP_MVP = 50
LEVELS = [(3000, 'Lenda'), (1500, 'Diamante'), (800, 'Ouro'), (300, 'Prata'), (0, 'Bronze')]
COUNTERS = ('games', 'wins', 'goals', 'assists', 'keeper_games', 'conceded', 'clean', 'xp', 'yellow', 'red', 'mvp')


def today():
    return datetime.now(LOCAL_TZ).date()


def xp_for(goals, assists, wins, mvp=0):
    """XP: 30 por gol, 20 por assistência, 10 por vitória e 50 por melhor da noite."""
    return XP_GOAL * goals + XP_ASSIST * assists + XP_WIN * wins + XP_MVP * mvp


def level_for(xp):
    """Nível pelo XP total: Bronze, Prata, Ouro, Diamante ou Lenda."""
    return next(name for threshold, name in LEVELS if xp >= threshold)


def empty_row(player):
    return {**player, **dict.fromkeys(COUNTERS, 0)}


def in_period(night, period, day):
    """True se a noite cai no período do filtro (mês, ano ou todos), no fuso de Manaus."""
    date = datetime.fromisoformat(night['date']).astimezone(LOCAL_TZ).date()
    if period == 'month':
        return (date.year, date.month) == (day.year, day.month)
    if period == 'year':
        return date.year == day.year
    return True


def count_match(rows, m, teams, positions):
    """Soma jogos, vitórias, gols, assistências e cartões de uma partida encerrada.

    Gols sofridos contam pela posição do jogador naquela noite, não pela posição atual.
    """
    a, b = m['teams']
    goals = {i: sum(e['team'] == i for e in m['events']) for i in (a, b)}
    for own, other in ((a, b), (b, a)):
        for pid in teams[own]:
            row = rows[pid]
            row['games'] += 1
            if goals[own] > goals[other]:
                row['wins'] += 1
            if positions[pid] == 'goleiro':
                row['keeper_games'] += 1
                row['conceded'] += goals[other]
                row['clean'] += int(goals[other] == 0)
    for e in m['events']:
        if not e['own']:
            rows[e['author']]['goals'] += 1
            if e['assist'] is not None:
                rows[e['assist']]['assists'] += 1
    for c in m.get('cards', []):
        rows[c['player']][c['color']] += 1


def calculate(nights, players, period, day):
    """Estatísticas e XP de cada jogador nas noites do período. O XP nunca é salvo: sai dos lances."""
    rows = {p['id']: empty_row(p) for p in players}
    for night in nights:
        if not in_period(night, period, day):
            continue
        for p in night['players']:  # quem jogou e depois saiu do cadastro continua contando
            rows.setdefault(p['id'], empty_row({**p, 'nickname': p['name']}))
        teams = {t['id']: t['players'] for t in night['teams']}
        positions = {p['id']: p['position'] for p in night['players']}
        for m in night['matches']:
            if m['status'] == 'finished':
                count_match(rows, m, teams, positions)
        for pid in (night.get('mvp') or {}).get('winners', []):
            rows[pid]['mvp'] += 1
    for row in rows.values():
        row['xp'] = xp_for(row['goals'], row['assists'], row['wins'], row['mvp'])
        row['level'] = level_for(row['xp'])
        row['average'] = row['conceded'] / row['keeper_games'] if row['keeper_games'] else None
    return list(rows.values())


def mvp_result(night, votes, now):
    """Resultado da votação da noite; None se a noite não teve votação (antiga ou aberta).

    votes é {player_id: votos}. A contagem fica oculta enquanto vota (evita efeito manada).
    Empate nos votos desempata pelo XP da noite; se ainda empatar, todos levam.
    """
    until = night.get('vote_until')
    if until is None:
        return None
    is_open = now < until
    winners = []
    if votes and not is_open:
        night_xp = {r['id']: r['xp'] for r in calculate([night], [], 'all', None)}
        best = max((votes[p], night_xp.get(p, 0)) for p in votes)
        winners = sorted(p for p in votes if (votes[p], night_xp.get(p, 0)) == best)
    return {'until': until, 'open': is_open, 'total': sum(votes.values()), 'winners': winners}
