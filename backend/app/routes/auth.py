"""Rotas de login, logout e verificação de sessão do administrador."""

from datetime import datetime, timezone

from fastapi import APIRouter, Depends, HTTPException, Request, Response
from sqlalchemy.orm import Session

from ..audit import audit
from ..database import LOGIN_LOCK, advisory_lock, get_session
from ..models import Auth
from ..schemas import Login
from ..security import (SESSION_LIFETIME, LoginThrottle, check_password, client_ip, cookie_secure,
                        require_admin, start_session)

router = APIRouter(prefix='/api')


def too_many_attempts(wait):
    minutes = max(1, round(wait / 60))
    return HTTPException(429, f'Muitas tentativas. Tente de novo em {minutes} min.', headers={'Retry-After': str(wait)})


@router.post('/login')
def login(data: Login, response: Response, request: Request, session: Session = Depends(get_session)):
    """Confere usuário e senha, abre a sessão (cookie httpOnly) e devolve o token CSRF.

    Erros repetidos bloqueiam por um tempo crescente; toda tentativa vai para a auditoria.
    """
    advisory_lock(session, LOGIN_LOCK)
    now = datetime.now(timezone.utc)
    ip = client_ip(request)
    throttle = LoginThrottle(session, data.username, ip, now)
    wait = throttle.wait_seconds()
    if wait:
        session.commit()  # grava a limpeza de registros vencidos
        raise too_many_attempts(wait)
    admin = check_password(session, data.username, data.password)
    if not admin:
        throttle.record_failure()
        audit(session, 'login.falhou', actor='visitante', ip=ip)
        session.commit()
        raise HTTPException(401, 'Credenciais inválidas')
    throttle.clear()
    token, csrf = start_session(session, request, now)
    audit(session, 'login', actor=admin.username, ip=ip)
    session.commit()
    response.set_cookie('session', token, httponly=True, secure=cookie_secure(), samesite='strict',
                        max_age=int(SESSION_LIFETIME.total_seconds()))
    return {'csrf': csrf}


@router.get('/me')
def me(auth: Auth = Depends(require_admin)):
    """Diz se há admin logado e devolve o CSRF; as telas usam para mostrar os botões de admin."""
    return {'csrf': auth.csrf}


@router.post('/logout')
def logout(response: Response, auth: Auth = Depends(require_admin), session: Session = Depends(get_session)):
    """Encerra a sessão no banco e apaga o cookie."""
    session.delete(auth)
    audit(session, 'logout')
    session.commit()
    response.delete_cookie('session')
    return {'ok': True}
