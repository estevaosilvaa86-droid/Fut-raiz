import os
from datetime import datetime, timezone

from .logs import get_logger
from .models import AuditLog

log = get_logger()


def audit(session, action, actor=None, **detail):
    """Registra a ação na mesma transação da mudança; o commit fica com quem chamou."""
    actor = actor or os.environ['ADMIN_USER']
    session.add(AuditLog(at=datetime.now(timezone.utc), actor=actor, action=action, detail=detail))
    log.info(action, extra={'fields': {'actor': actor}})
