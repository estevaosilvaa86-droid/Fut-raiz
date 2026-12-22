"""Perfil do jogador: estatísticas da carreira, posição no ranking e histórico partida a partida."""

from .stats import calculate, today, xp_for


def rank_of(rows, pid):
    """Posição no ranking de XP entre quem já jogou; None se o jogador não jogou."""
    ranked = sorted((r for r in rows if r['games']), key=lambda r: (-r['xp'], r['nickname']))
    return next((i for i, r in enumerate(ranked, 1) if r['id'] == pid), None)


def result(goals_for, goals_against):
    if goals_for > goals_against:
        return 'Vitória'
    return 'Derrota' if goals_for < goals_against else 'Empate'


def match_history(pid, nights):
    """Uma linha por partida encerrada que o jogador disputou, com o XP acumulado."""
    history = []
    total = 0
    for night in nights:
        teams = {t['id']: t for t in night['teams']}
        for number, m in enumerate(night['matches'], 1):
            if m['status'] != 'finished':
                continue
            a, b = m['teams']
            own = next((t for t in (a, b) if pid in teams[t]['players']), None)
            if own is None:
                continue
            other = b if own == a else a
            goals_for = sum(e['team'] == own for e in m['events'])
            goals_against = sum(e['team'] == other for e in m['events'])
            goals = sum(not e['own'] and e['author'] == pid for e in m['events'])
            assists = sum(not e['own'] and e['assist'] == pid for e in m['events'])
            earned = xp_for(goals, assists, int(goals_for > goals_against))
            total += earned
            history.append(dict(night=night['id'], date=night['date'], match=number, team=teams[own]['name'],
                                opponent=teams[other]['name'], gf=goals_for, ga=goals_against, goals=goals,
                                assists=assists, xp=earned, total_xp=total, result=result(goals_for, goals_against)))
    return history


def build_profile(pid, players, nights):
    """Monta o perfil completo do jogador: números da carreira, ranking, aproveitamento e histórico."""
    rows = calculate(nights, players, 'all', today())
    row = next(r for r in rows if r['id'] == pid)
    history = match_history(pid, nights)
    draws = sum(h['result'] == 'Empate' for h in history)
    losses = sum(h['result'] == 'Derrota' for h in history)
    win_rate = 100 * row['wins'] / row['games'] if row['games'] else 0
    return {**row, 'rank': rank_of(rows, pid), 'draws': draws, 'losses': losses,
            'win_rate': win_rate, 'history': history[::-1]}
