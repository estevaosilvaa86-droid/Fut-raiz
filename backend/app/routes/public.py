"""Leituras públicas: histórico de noites, ranking e perfil."""

from datetime import UTC, datetime
from typing import Literal

from fastapi import APIRouter, Depends, HTTPException, Query
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from ..database import get_session
from ..match import project, public_view
from ..models import MvpVote, Night, Player
from ..profiles import build_profile
from ..stats import calculate, mvp_result, today

router = APIRouter(prefix='/api')

# Jogos mínimos para o goleiro entrar no ranking de menos gols sofridos.
KEEPER_MIN_GAMES_NIGHT = 2
KEEPER_MIN_GAMES = 5
MAX_PAGE = 100


def current_view(night, now):
    """Noite pública com o fim por tempo projetado (ver match.project). Noite fechada não muda."""
    data = night.data if night.data['closed'] else project(night.data, now)
    return {'id': night.id, **public_view(data)}


def vote_counts(session, night_ids):
    """{night_id: {player_id: votos}} numa consulta só."""
    counts = {}
    query = (
        select(MvpVote.night_id, MvpVote.player_id, func.count())
        .where(MvpVote.night_id.in_(night_ids))
        .group_by(MvpVote.night_id, MvpVote.player_id)
    )
    for night_id, player_id, total in session.execute(query):
        counts.setdefault(night_id, {})[player_id] = total
    return counts


def load_nights(session, newest_first=True, query=None):
    """Noites públicas, cada uma com o resultado da votação do melhor da noite (mvp)."""
    if query is None:
        query = select(Night).order_by(Night.id.desc() if newest_first else Night.id)
    now = datetime.now(UTC).timestamp()
    nights = [current_view(n, now) for n in session.scalars(query)]
    counts = vote_counts(session, [n['id'] for n in nights])
    for n in nights:
        n['mvp'] = mvp_result(n, counts.get(n['id'], {}), now)
    return nights


def has_provisional(nights):
    return any(m.get('provisional') for n in nights for m in n['matches'])


@router.get('/nights')
def list_nights(
    limit: int | None = Query(None, ge=1, le=MAX_PAGE),
    before: int | None = Query(None, ge=1),
    session: Session = Depends(get_session),
):
    """Noites da mais recente para a mais antiga. Com limit, pagina; before é o id da última noite já carregada.

    Sem limit devolve todas: a tela do admin precisa das versões de todas para zerar a temporada.
    """
    query = select(Night).order_by(Night.id.desc())
    if before is not None:
        query = query.where(Night.id < before)
    if limit is not None:
        query = query.limit(limit)
    return load_nights(session, query=query)


@router.get('/rankings')
def rankings(period: Literal['night', 'month', 'year', 'all'] = 'all', session: Session = Depends(get_session)):
    nights = load_nights(session)
    players = [{'id': p.id, 'nickname': p.nickname, 'position': p.position} for p in session.scalars(select(Player))]
    day = today()
    levels = {r['id']: r['level'] for r in calculate(nights, players, 'all', day)}  # o nível é sempre o da carreira
    rows = calculate(nights[:1] if period == 'night' else nights, players, period, day)
    for row in rows:
        row['level'] = levels[row['id']]
    keeper_games = KEEPER_MIN_GAMES_NIGHT if period == 'night' else KEEPER_MIN_GAMES
    provisional = has_provisional(nights[:1] if period == 'night' else nights)
    return {'players': rows, 'minimum_keeper_games': keeper_games, 'provisional': provisional}


@router.get('/players/{player_id}/profile')
def profile(player_id: int, session: Session = Depends(get_session)):
    if not session.get(Player, player_id):
        raise HTTPException(404, 'Jogador não encontrado')
    players = [p.as_public_dict() for p in session.scalars(select(Player))]
    nights = load_nights(session, newest_first=False)
    return {**build_profile(player_id, players, nights), 'provisional': has_provisional(nights)}
