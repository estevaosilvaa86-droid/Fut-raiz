"""Conexão com o banco (PostgreSQL em produção, SQLite nos testes) e travas contra comandos simultâneos."""

import os

from sqlalchemy import create_engine, text
from sqlalchemy.orm import DeclarativeBase, Session

engine = create_engine(os.environ['DATABASE_URL'], pool_pre_ping=True)

# Chaves das travas do Postgres (pg_advisory_xact_lock). A 726203 é das migrations.
LIVE_LOCK = 726201
LOGIN_LOCK = 726202


class Base(DeclarativeBase):
    pass


def get_session():
    """Abre uma sessão do banco por requisição e fecha no fim (usada com Depends nas rotas)."""
    with Session(engine) as session:
        yield session


def advisory_lock(session, key):
    """Enfileira transações concorrentes até o commit. O SQLite dos testes não precisa."""
    if session.bind.dialect.name == 'postgresql':
        session.execute(text('SELECT pg_advisory_xact_lock(:key)'), {'key': key})
