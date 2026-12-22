"""Rotas de jogadores: listar (público) e cadastrar ou editar (admin)."""

from fastapi import APIRouter, Depends, HTTPException, Request
from sqlalchemy import select
from sqlalchemy.orm import Session

from ..audit import audit
from ..database import get_session
from ..models import Player
from ..schemas import PlayerInput
from ..security import require_admin, valid_session

router = APIRouter(prefix='/api')


def player_values(data):
    """Limpa espaços e valida nome e apelido antes de gravar."""
    values = data.model_dump()
    values['name'] = values['name'].strip()
    values['nickname'] = values['nickname'].strip()
    if not values['name'] or not values['nickname']:
        raise HTTPException(422, 'Nome e apelido obrigatórios')
    values['photo'] = str(values['photo']) if values['photo'] else None
    return values


@router.get('/players')
def list_players(request: Request, session: Session = Depends(get_session)):
    """Lista jogadores. Visitante vê só o apelido; o nome completo é exclusivo do admin."""
    is_admin = valid_session(request, session) is not None
    players = session.scalars(select(Player).order_by(Player.nickname))
    return [p.as_dict() if is_admin else p.as_public_dict() for p in players]


@router.post('/players', status_code=201)
def create_player(data: PlayerInput, auth=Depends(require_admin), session: Session = Depends(get_session)):
    player = Player(**player_values(data))
    session.add(player)
    session.flush()
    audit(session, 'jogador.criar', player=player.id)
    session.commit()
    session.refresh(player)
    return player.as_dict()


@router.put('/players/{id}')
def update_player(id: int, data: PlayerInput, auth=Depends(require_admin), session: Session = Depends(get_session)):
    player = session.get(Player, id)
    if not player:
        raise HTTPException(404, 'Jogador não encontrado')
    before = player.as_dict()
    for key, value in player_values(data).items():
        setattr(player, key, value)
    audit(session, 'jogador.editar', player=id, before=before)
    session.commit()
    session.refresh(player)
    return player.as_dict()
