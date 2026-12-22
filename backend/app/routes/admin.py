"""Ferramentas do admin: corrigir histórico, zerar temporada e exportar backup."""
import copy
from datetime import datetime, timezone

from fastapi import APIRouter, Depends, HTTPException
from fastapi.responses import JSONResponse
from sqlalchemy import select
from sqlalchemy.orm import Session

from .. import match
from ..audit import audit
from ..database import LIVE_LOCK, advisory_lock, get_session
from ..match import fail
from ..models import Night, Player
from ..schemas import HistoryChange, ResetHistory
from ..security import require_admin

router = APIRouter(prefix='/api/admin')


@router.post('/history/{night_id}')
def change_history(night_id: int, c: HistoryChange, session: Session = Depends(get_session), auth=Depends(require_admin)):
    """Corrige um gol ou apaga uma partida de uma noite já encerrada (com auditoria do antes)."""
    advisory_lock(session, LIVE_LOCK)
    night = session.get(Night, night_id)
    if not night:
        raise HTTPException(404, 'Noite não encontrada')
    d = copy.deepcopy(night.data)
    if not d['closed'] or d['version'] != c.version:
        fail('Noite aberta ou versão desatualizada')
    before = match.correct_history(d, c)
    audit(session, 'historico.' + c.action, night=night_id, match=c.match, change=c.model_dump(), before=before)
    d['version'] += 1
    night.data = d
    session.commit()
    return {'ok': True}


@router.post('/reset')
def reset_history(c: ResetHistory, session: Session = Depends(get_session), auth=Depends(require_admin)):
    """Zera a temporada: apaga todas as noites, guardando antes uma cópia completa na auditoria."""
    advisory_lock(session, LIVE_LOCK)
    nights = list(session.scalars(select(Night)))
    if any(not n.data['closed'] for n in nights):
        fail('Encerre a noite atual primeiro')
    if c.versions != {str(n.id): n.data['version'] for n in nights}:
        fail('Histórico mudou. Atualize a página')
    audit(session, 'temporada.zerar', backup=[{'id': n.id, 'data': n.data} for n in nights])  # cópia para restaurar
    for night in nights:
        session.delete(night)
    session.commit()
    return {'ok': True}


@router.get('/export')
def export(session: Session = Depends(get_session), auth=Depends(require_admin)):
    """Baixa um backup JSON com todos os jogadores e noites."""
    now = datetime.now(timezone.utc)
    data = {
        'exported_at': now.isoformat(),
        'players': [p.as_dict() for p in session.scalars(select(Player).order_by(Player.id))],
        'nights': [{'id': n.id, 'data': n.data} for n in session.scalars(select(Night).order_by(Night.id))],
    }
    filename = f'fut-raiz-{now:%Y-%m-%d}.json'
    return JSONResponse(data, headers={'Content-Disposition': f'attachment; filename="{filename}"'})
