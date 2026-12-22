"""Segurança do admin: senha, sessão por cookie, proteção CSRF e bloqueio de tentativas de login."""

import hashlib
import os
import secrets
from datetime import datetime, timedelta, timezone

from fastapi import Depends, HTTPException, Request
from pwdlib import PasswordHash
from sqlalchemy import delete
from sqlalchemy.orm import Session

from .database import get_session
from .models import Admin, Auth, LoginAttempt

passwords = PasswordHash.recommended()
DUMMY_HASH = passwords.hash(secrets.token_urlsafe(16))  # iguala o tempo do login com usuário inexistente

ADMIN_PASSWORD_MIN = 12
SESSION_LIFETIME = timedelta(hours=12)
SESSION_IDLE = timedelta(hours=2)          # sem uso por 2 h, a sessão cai mesmo antes das 12 h
LAST_SEEN_STEP = timedelta(minutes=1)      # evita uma escrita no banco por requisição
LOGIN_WINDOW = timedelta(minutes=15)
FAILS_PER_IP = 5      # depois disso, espera de 1, 2, 4, 8 e 15 minutos
FAILS_PER_USER = 50   # teto contra tentativas espalhadas por muitos IPs
MAX_WAIT_MINUTES = 15
READ_METHODS = ('GET', 'HEAD')


def digest(text):
    """Hash SHA-256: o banco guarda só o hash de tokens, então quem lê o banco não consegue usá-los."""
    return hashlib.sha256(text.encode()).hexdigest()


def utc(value):
    """O SQLite devolve datas sem fuso; o Postgres, com fuso."""
    return value.replace(tzinfo=timezone.utc) if value.tzinfo is None else value


def cookie_secure():
    return os.getenv('COOKIE_SECURE', 'true') == 'true'


# ---------- Sessão ----------

def valid_session(request, session):
    """Sessão do cookie, se ainda vale (dentro das 12 h e usada nas últimas 2 h)."""
    auth = session.get(Auth, digest(request.cookies.get('session', '')))
    now = datetime.now(timezone.utc)
    if not auth or utc(auth.expires) <= now:
        return None
    if auth.last_seen is not None and now - utc(auth.last_seen) >= SESSION_IDLE:
        return None
    return auth


def require_admin(request: Request, session: Session = Depends(get_session)):
    """Dependência das rotas de admin: exige sessão válida e, em escrita, o token CSRF."""
    auth = valid_session(request, session)
    if not auth:
        raise HTTPException(401, 'Login necessário')
    if request.method not in READ_METHODS and not secrets.compare_digest(auth.csrf, request.headers.get('X-CSRF-Token', '')):
        raise HTTPException(403, 'CSRF inválido')
    touch(session, auth)
    return auth


def touch(session, auth):
    """Atualiza o "visto por último" da sessão (no máximo uma vez por minuto) para medir a inatividade."""
    now = datetime.now(timezone.utc)
    if auth.last_seen is None or now - utc(auth.last_seen) > LAST_SEEN_STEP:
        auth.last_seen = now
        session.commit()


def start_session(session, request, now):
    """Troca a sessão antiga (se houver) por uma nova; devolve (token do cookie, csrf)."""
    old = request.cookies.get('session')
    if old:
        session.execute(delete(Auth).where(Auth.token == digest(old)))
    token = secrets.token_urlsafe(32)
    csrf = secrets.token_hex(32)
    session.execute(delete(Auth).where(Auth.expires <= now))
    session.add(Auth(token=digest(token), csrf=csrf, expires=now + SESSION_LIFETIME, last_seen=now))
    return token, csrf


def check_password(session, username, password):
    """Devolve o admin se a senha confere. Sempre roda o hash, para não revelar se o usuário existe."""
    admin = session.get(Admin, username)
    ok = passwords.verify(password, admin.password if admin else DUMMY_HASH)
    return admin if ok and admin is not None else None


def sync_admin(session):
    """Garante que o único admin é o do ambiente, com a senha do ambiente."""
    username = os.environ['ADMIN_USER']
    password = os.environ['ADMIN_PASSWORD']
    if len(password) < ADMIN_PASSWORD_MIN:
        raise RuntimeError('Senha admin precisa de 12 caracteres')
    existing = session.get(Admin, username)
    if not existing:
        session.add(Admin(username=username, password=passwords.hash(password)))
        session.execute(delete(Auth))
    elif not passwords.verify(password, existing.password):
        existing.password = passwords.hash(password)
        session.execute(delete(Auth))
    session.execute(delete(Admin).where(Admin.username != username))
    session.commit()


# ---------- Bloqueio de login ----------

def client_ip(request):
    """IP de quem fez a requisição, usado no bloqueio de login."""
    # No Render o proxy acrescenta o IP real no fim do X-Forwarded-For; o começo pode ser forjado.
    if os.getenv('TRUST_PROXY') == 'true':
        forwarded = request.headers.get('x-forwarded-for', '').split(',')[-1].strip()
        if forwarded:
            return forwarded
    return request.client.host if request.client else 'desconhecido'


class LoginThrottle:
    """Conta falhas por usuário+IP (espera crescente) e por usuário (teto geral)."""

    def __init__(self, session, username, ip, now):
        self.session, self.now = session, now
        self.keys = {'ip': digest(f'ip|{username}|{ip}'), 'user': digest(f'user|{username}')}
        self.limits = {'ip': FAILS_PER_IP, 'user': FAILS_PER_USER}
        self.rows = {}
        self.waits = {}
        for kind in self.keys:
            self.rows[kind], self.waits[kind] = self._lock_seconds(kind)

    def wait_seconds(self):
        return max(self.waits.values())

    def record_failure(self):
        for kind in self.keys:
            self._count_failure(kind, backoff=kind == 'ip')

    def clear(self):
        for row in self.rows.values():
            if row:
                self.session.delete(row)

    def _lock_seconds(self, kind):
        """Devolve (registro, segundos de bloqueio restantes) e limpa registros vencidos."""
        row = self.session.get(LoginAttempt, self.keys[kind])
        limit = self.limits[kind]
        if row and utc(row.until) <= self.now - (LOGIN_WINDOW if row.count >= limit else timedelta(0)):
            self.session.delete(row)
            self.session.flush()
            row = None
        if row and row.count >= limit and utc(row.until) > self.now:
            return row, int((utc(row.until) - self.now).total_seconds()) + 1
        return row, 0

    def _count_failure(self, kind, backoff):
        row = self.rows[kind]
        if not row:
            row = LoginAttempt(key=self.keys[kind], count=0, until=self.now)
            self.session.add(row)
        row.count += 1
        over = row.count - self.limits[kind]
        if backoff and over >= 0:
            row.until = self.now + timedelta(minutes=min(MAX_WAIT_MINUTES, 2 ** min(over, 4)))
        else:
            row.until = self.now + LOGIN_WINDOW
