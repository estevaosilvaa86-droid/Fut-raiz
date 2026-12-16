from datetime import datetime

from sqlalchemy import JSON, Boolean, CheckConstraint, DateTime, Integer, String
from sqlalchemy.orm import Mapped, mapped_column

from .database import Base

PLAYER_FIELDS = ('id', 'name', 'nickname', 'position', 'photo', 'active')


class Player(Base):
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
    __tablename__ = 'users'
    username: Mapped[str] = mapped_column(String(100), primary_key=True)
    password: Mapped[str] = mapped_column(String(500))


class Auth(Base):
    __tablename__ = 'auth_sessions'
    token: Mapped[str] = mapped_column(String(64), primary_key=True)
    csrf: Mapped[str] = mapped_column(String(64))
    expires: Mapped[datetime] = mapped_column(DateTime(timezone=True), index=True)  # limpeza das vencidas
    last_seen: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))


class LoginAttempt(Base):
    __tablename__ = 'login_attempts'
    __table_args__ = (CheckConstraint('count >= 0', name='ck_login_attempts_count'),)
    key: Mapped[str] = mapped_column(String(64), primary_key=True)
    count: Mapped[int] = mapped_column(Integer)
    until: Mapped[datetime] = mapped_column(DateTime(timezone=True))


class AuditLog(Base):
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
