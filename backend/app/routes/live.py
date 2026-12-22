"""Partida ao vivo: leitura pública e comandos do admin (online ou da fila offline)."""
import copy
import hashlib
import json
import math
from datetime import datetime, timezone

from fastapi import APIRouter, Depends
from sqlalchemy import select
from sqlalchemy.orm import Session

from .. import match
from ..audit import audit
from ..database import LIVE_LOCK, advisory_lock, get_session
from ..match import fail
from ..models import Night, Player
from ..schemas import Command
from ..security import require_admin

router = APIRouter(prefix='/api')

MAX_OFFLINE_SECONDS = 12 * 3600   # comando da fila offline pode ter até 12 h
CLOCK_TOLERANCE = 5               # relógio do celular um pouco adiantado
MAX_RECEIPTS = 5000               # recibos guardados por noite para reconhecer reenvios
RECEIPTS_AFTER_CLOSE = 50         # noite fechada só precisa reconhecer reenvios recentes


def server_now():
    return datetime.now(timezone.utc).timestamp()


def latest_night(session, lock=False):
    """A noite mais recente; com lock=True trava a linha até o commit."""
    query = select(Night).order_by(Night.id.desc()).limit(1)
    return session.scalar(query.with_for_update() if lock else query)


def snapshot(d, night_id):
    """Noite sem os campos internos, mais a hora do servidor (o celular acerta o cronômetro por ela)."""
    return {**match.public_view(d), 'id': night_id, 'server_time': server_now()}


@router.get('/live')
def read_live(session: Session = Depends(get_session)):
    """Estado atual da noite para qualquer pessoa (placar, cronômetro, fila)."""
    night = latest_night(session)
    if not night:
        return None
    d = match.project(night.data, server_now())
    projected = bool(d['matches']) and d['matches'][-1].get('provisional', False)
    return {**snapshot(d, night.id), 'expiry_pending': projected}


@router.post('/live')
def command(c: Command, session: Session = Depends(get_session), auth=Depends(require_admin)):
    """Recebe um comando do admin (criar noite, gol, cartão, pausar...) e aplica um de cada vez."""
    advisory_lock(session, LIVE_LOCK)  # um comando por vez, mesmo com vários admins
    night = latest_night(session, lock=True)
    if c.action == 'create':
        return create_night(session, night, c)
    if not night:
        fail('Crie uma noite')
    return apply_command(session, night, c)


def create_night(session, night, c):
    """Abre uma noite nova com os jogadores presentes; só se a anterior já estiver encerrada."""
    if night and not night.data['closed']:
        fail('Encerre a noite anterior')
    if c.version != (night.data['version'] if night else 0):
        fail('Estado desatualizado')
    ids = c.payload.get('players', [])
    match.check_presence(ids)
    active = session.scalars(select(Player).where(Player.active.is_(True), Player.id.in_(ids)))
    roster = [{'id': p.id, 'name': p.nickname, 'position': p.position} for p in active]
    match.check_roster(roster, ids)
    d = match.new_night(roster, datetime.now(timezone.utc).isoformat())
    night = Night(data=d)
    session.add(night)
    session.flush()
    audit(session, 'noite.criar', night=night.id, players=ids)
    session.commit()
    return {**d, 'id': night.id, 'server_time': server_now()}


def fingerprint(c):
    """Assinatura do comando, para reconhecer um reenvio idêntico."""
    return hashlib.sha256(json.dumps(c.model_dump(), sort_keys=True).encode()).hexdigest()


def command_time(c, d):
    """Horário do comando: o do celular (fila offline) dentro da janela aceita, ou o do servidor."""
    now = server_now()
    at = now if c.at is None else c.at
    if not math.isfinite(at) or at < now - MAX_OFFLINE_SECONDS or at > now + CLOCK_TOLERANCE:
        fail('Horário do comando inválido')
    if at < d.get('_last_at', datetime.fromisoformat(d['date']).timestamp()):
        fail('Comando anterior ao último registro')
    return at


def remember(receipts, command_id, signature, keep):
    """Guarda o recibo e descarta os mais antigos, sem nunca bloquear a noite.

    É seguro: um comando antigo reenviado depois de perder o recibo é recusado pela
    checagem de horário (anterior ao último registro) ou de versão, e não é aplicado de novo.
    """
    receipts[command_id] = signature
    for old in list(receipts)[:-keep]:
        del receipts[old]


def apply_command(session, night, c):
    """Valida e aplica um comando na noite e grava.

    Confere a noite, ignora reenvio já aplicado, valida horário e versão, aplica a regra
    (match.apply), registra na auditoria e salva o documento da noite.
    """
    d = copy.deepcopy(night.data)
    if c.night_id is not None and c.night_id != night.id:
        fail('A noite mudou; preserve os registros locais')
    receipts = d.setdefault('_receipts', {})
    signature = fingerprint(c)
    if c.command_id in receipts:  # repetição do mesmo comando: responde sem aplicar de novo
        if receipts[c.command_id] != signature:
            fail('Identificador reutilizado')
        return snapshot(d, night.id)
    at = command_time(c, d)
    if c.version != d['version']:
        fail('Estado atualizado por outro comando. Tente novamente.')
    if d['closed']:
        fail('Noite encerrada')
    match.reconcile(d, at)
    payload = match.apply(d, c.action, c.payload, at)
    d['version'] += 1
    d['_last_at'] = at
    audit(session, 'partida.' + c.action, night=night.id, match=len(d['matches']), payload=payload)
    if c.command_id:
        remember(receipts, c.command_id, signature, RECEIPTS_AFTER_CLOSE if d['closed'] else MAX_RECEIPTS)
    night.data = d
    session.commit()
    return snapshot(d, night.id)
