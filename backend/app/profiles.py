"""Perfil do jogador: estatísticas da carreira, posição no ranking e histórico partida a partida."""

from .stats import calculate, today, xp_for

# Conquistas: só medalha, não dão XP. (chave, nome, descrição, contador, meta, só para goleiro)
ACHIEVEMENTS = [
    ('doblete', 'Doblete', '2 gols numa partida', 'best_goals', 2, False),
    ('garcom', 'Garçom', '2 assistências numa partida', 'best_assists', 2, False),
    ('gols-10', 'Artilheiro', '10 gols na carreira', 'goals', 10, False),
    ('gols-50', 'Matador', '50 gols na carreira', 'goals', 50, False),
    ('gols-100', 'Lenda do gol', '100 gols na carreira', 'goals', 100, False),
    ('assist-25', 'Maestro', '25 assistências na carreira', 'assists', 25, False),
    ('jogos-50', 'Raiz', '50 partidas jogadas', 'games', 50, False),
    ('vitorias-25', 'Vencedor', '25 vitórias', 'wins', 25, False),
    ('paredao-10', 'Paredão', '10 jogos sem sofrer gol', 'clean', 10, True),
    ('mvp-1', 'Craque da noite', 'Eleito o melhor da noite', 'mvp', 1, False),
    ('mvp-5', 'Ídolo da galera', '5 vezes melhor da noite', 'mvp', 5, False),
]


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
            history.append(
                dict(
                    night=night['id'],
                    date=night['date'],
                    match=number,
                    team=teams[own]['name'],
                    opponent=teams[other]['name'],
                    gf=goals_for,
                    ga=goals_against,
                    goals=goals,
                    assists=assists,
                    xp=earned,
                    total_xp=total,
                    result=result(goals_for, goals_against),
                )
            )
    return history


def achievements(row, history):
    """Cada conquista com o progresso do jogador. As de goleiro só aparecem para quem já foi goleiro."""
    counters = {
        **row,
        'best_goals': max((h['goals'] for h in history), default=0),
        'best_assists': max((h['assists'] for h in history), default=0),
    }
    keeper = row['keeper_games'] > 0 or row['position'] == 'goleiro'
    return [
        {
            'key': key,
            'name': name,
            'description': text,
            'goal': goal,
            'progress': min(counters[field], goal),
            'earned': counters[field] >= goal,
        }
        for key, name, text, field, goal, keeper_only in ACHIEVEMENTS
        if keeper or not keeper_only
    ]


def build_profile(pid, players, nights):
    """Monta o perfil completo do jogador: números da carreira, ranking, aproveitamento e histórico."""
    rows = calculate(nights, players, 'all', today())
    row = next(r for r in rows if r['id'] == pid)
    history = match_history(pid, nights)
    draws = sum(h['result'] == 'Empate' for h in history)
    losses = sum(h['result'] == 'Derrota' for h in history)
    win_rate = 100 * row['wins'] / row['games'] if row['games'] else 0
    return {
        **row,
        'rank': rank_of(rows, pid),
        'draws': draws,
        'losses': losses,
        'win_rate': win_rate,
        'achievements': achievements(row, history),
        'history': history[::-1],
    }
