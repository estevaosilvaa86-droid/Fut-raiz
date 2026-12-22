"""Votação pública do melhor da noite: link aberto, um voto por celular (cookie)."""
import secrets
from datetime import datetime, timezone

from fastapi import APIRouter, Depends, HTTPException, Request, Response
from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from ..database import get_session
from ..match import fail
from ..models import MvpVote, Night, Player
from ..schemas import VoteInput
from ..security import cookie_secure, digest
from ..stats import mvp_result
from .public import vote_counts

router = APIRouter(prefix='/api')

VOTER_COOKIE_SECONDS = 365 * 24 * 3600


def voting_night(session, night_id):
    night = session.get(Night, night_id)
    if not night or 'vote_until' not in night.data:
        raise HTTPException(404, 'Esta noite não tem votação')
    return night


def ballot(session, night, voter):
    """O que a página de votação mostra: candidatos, se está aberta, se este celular já votou e o resultado."""
    now = datetime.now(timezone.utc).timestamp()
    photos = dict(session.execute(select(Player.id, Player.photo)).all())
    candidates = [{'id': p['id'], 'name': p['name'], 'position': p['position'], 'photo': photos.get(p['id'])}
                  for p in night.data['players']]
    voted = voter is not None and session.scalar(
        select(MvpVote.id).where(MvpVote.night_id == night.id, MvpVote.voter == voter)) is not None
    result = mvp_result(night.data, vote_counts(session, [night.id]).get(night.id, {}), now)
    return {'night': night.id, 'date': night.data['date'], 'candidates': candidates, 'voted': voted, **result}


def voter_of(request):
    token = request.cookies.get('voter')
    return digest(token) if token else None


@router.get('/nights/{night_id}/vote')
def read_vote(night_id: int, request: Request, session: Session = Depends(get_session)):
    return ballot(session, voting_night(session, night_id), voter_of(request))


@router.post('/nights/{night_id}/vote')
def cast_vote(night_id: int, v: VoteInput, request: Request, response: Response,
              session: Session = Depends(get_session)):
    """Registra o voto. O cookie identifica o celular; quem nunca votou recebe um agora."""
    night = voting_night(session, night_id)
    if datetime.now(timezone.utc).timestamp() >= night.data['vote_until']:
        fail('Votação encerrada')
    if v.player not in {p['id'] for p in night.data['players']}:
        fail('Jogador não jogou nesta noite')
    token = request.cookies.get('voter')
    if not token:
        token = secrets.token_urlsafe(32)
        response.set_cookie('voter', token, httponly=True, secure=cookie_secure(), samesite='lax',
                            max_age=VOTER_COOKIE_SECONDS)
    session.add(MvpVote(night_id=night.id, voter=digest(token), player_id=v.player, at=datetime.now(timezone.utc)))
    try:
        session.commit()
    except IntegrityError:  # o índice único garante um voto por celular, mesmo com dois cliques juntos
        session.rollback()
        fail('Este celular já votou nesta noite')
    return ballot(session, night, digest(token))
