"""Tabelas do banco.

Jogadores, admin e sessões ficam em tabelas comuns. Cada noite de futsal fica inteira
num documento JSON (tabela futsal_nights): elenco, times, fila, partidas, gols e cartões.
"""

from datetime import datetime

from sqlalchemy import JSON, Boolean, CheckConstraint, DateTime, ForeignKey, Integer, String, UniqueConstraint
from sqlalchemy.orm import Mapped, mapped_column

from .database import Base

PLAYER_FIELDS = ('id', 'name', 'nickname', 'position', 'photo', 'active')


class Player(Base):
    """Jogador cadastrado. Desativar não apaga: o histórico continua contando."""

    __tablename__ = 'players'
    __table_args__ = (CheckConstraint("position IN ('linha', 'goleiro')", name='ck_players_position'),)
    id: Mapped[int] = mapped_column(primary_key=True)
    name: Mapped[str] = mapped_column(String(100))
    nickname: Mapped[str] = mapped_column(String(60))
    position: Mapped[str] = mapped_column(String(10))
    photo: Mapped[str | None] = mapped_column(String(2048))
    active: Mapped[bool] = mapped_column(Boolean, default=True)

    def as_dict(self):
        return {field: getattr(self, field) for field in PLAYER_FIELDS}

    def as_public_dict(self):
        """Para visitantes: o nome completo é privado; apelido e foto são públicos."""
        return {**self.as_dict(), 'name': self.nickname}


class Admin(Base):
    """O único administrador; usuário e senha vêm do .env (ver security.sync_admin)."""

    __tablename__ = 'users'
    username: Mapped[str] = mapped_column(String(100), primary_key=True)
    password: Mapped[str] = mapped_column(String(500))


class Auth(Base):
    """Sessão de login aberta. Guarda só o hash do token do cookie, nunca o token."""

    __tablename__ = 'auth_sessions'
    token: Mapped[str] = mapped_column(String(64), primary_key=True)
    csrf: Mapped[str] = mapped_column(String(64))
    expires: Mapped[datetime] = mapped_column(DateTime(timezone=True), index=True)  # limpeza das vencidas
    last_seen: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))


class LoginAttempt(Base):
    """Contador de senhas erradas, para bloquear quem tenta adivinhar."""

    __tablename__ = 'login_attempts'
    __table_args__ = (CheckConstraint('count >= 0', name='ck_login_attempts_count'),)
    key: Mapped[str] = mapped_column(String(64), primary_key=True)
    count: Mapped[int] = mapped_column(Integer)
    until: Mapped[datetime] = mapped_column(DateTime(timezone=True))


class AuditLog(Base):
    """Uma linha por ação do admin: quando, quem, o quê e os detalhes."""

    __tablename__ = 'audit_log'
    id: Mapped[int] = mapped_column(primary_key=True)
    at: Mapped[datetime] = mapped_column(DateTime(timezone=True), index=True)
    actor: Mapped[str] = mapped_column(String(100))
    action: Mapped[str] = mapped_column(String(40), index=True)
    detail: Mapped[dict] = mapped_column(JSON)


class Night(Base):
    """Uma noite de futsal inteira (elenco, times, fila e partidas) num documento JSON."""

    __tablename__ = 'futsal_nights'
    id: Mapped[int] = mapped_column(primary_key=True)
    data: Mapped[dict] = mapped_column(JSON)


class MvpVote(Base):
    """Voto no melhor da noite. voter é o hash do cookie do celular: um voto por celular e noite."""

    __tablename__ = 'mvp_votes'
    __table_args__ = (UniqueConstraint('night_id', 'voter', name='uq_mvp_votes_night_voter'),)
    id: Mapped[int] = mapped_column(primary_key=True)
    night_id: Mapped[int] = mapped_column(ForeignKey('futsal_nights.id'), index=True)
    voter: Mapped[str] = mapped_column(String(64))
    player_id: Mapped[int] = mapped_column(Integer)
    at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
