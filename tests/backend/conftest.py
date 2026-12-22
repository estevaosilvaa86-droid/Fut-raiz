"""Preparação dos testes: banco SQLite descartável, login do admin e uma noite pronta para jogar."""

import os
import sys
import tempfile
import time
import uuid
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[2]
DB_FILE = Path(tempfile.mkdtemp()) / 'fut-raiz-test.db'
os.environ.update(
    # TEST_DATABASE_URL roda a suíte num Postgres descartável; sem ela, usa SQLite.
    DATABASE_URL=os.getenv('TEST_DATABASE_URL', f'sqlite:///{DB_FILE.as_posix()}'),
    ADMIN_USER='admin',
    ADMIN_PASSWORD='senha-de-teste-123',
    COOKIE_SECURE='false',
    APP_ENV='test',
)
os.chdir(ROOT)  # StaticFiles usa o caminho relativo "frontend"
sys.path.insert(0, str(ROOT))

from fastapi.testclient import TestClient  # noqa: E402
from sqlalchemy import text  # noqa: E402

from backend.app.database import Base, engine  # noqa: E402
from backend.app.main import app  # noqa: E402
from backend.app.match import integrity_problems  # noqa: E402

ADMIN = ('admin', 'senha-de-teste-123')


def reset_database():
    Base.metadata.drop_all(engine)
    with engine.begin() as conn:
        conn.execute(text('DROP TABLE IF EXISTS alembic_version'))


@pytest.fixture
def client():
    reset_database()
    with TestClient(app) as c:
        yield c


def login(client):
    r = client.post('/api/login', json={'username': ADMIN[0], 'password': ADMIN[1]})
    assert r.status_code == 200, r.text
    return {'X-CSRF-Token': r.json()['csrf']}


@pytest.fixture
def admin(client):
    return login(client)


def new_player(client, headers, nickname, position='linha', **extra):
    body = {'name': f'{nickname} Completo', 'nickname': nickname, 'position': position, **extra}
    r = client.post('/api/players', json=body, headers=headers)
    assert r.status_code == 201, r.text
    return r.json()


class Live:
    """Envia comandos ao vivo com versão, identificador e horário corretos."""

    def __init__(self, client, headers):
        self.client, self.headers, self.state = client, headers, None

    def send(self, action, payload=None, **override):
        body = {'action': action, 'payload': payload or {}, 'version': self.state['version'] if self.state else 0}
        if action not in ('create', 'teams'):
            body.update(night_id=self.state['id'], command_id=str(uuid.uuid4()), at=time.time())
        body.update(override)
        r = self.client.post('/api/live', json=body, headers=self.headers)
        if r.status_code == 200:
            self.state = r.json()
        return r

    def ok(self, action, payload=None, **override):
        r = self.send(action, payload, **override)
        assert r.status_code == 200, r.text
        assert integrity_problems(self.state) == []  # todo comando aceito deixa o JSON íntegro
        return self.state


@pytest.fixture
def night(client, admin):
    """Noite com 2 times completos e a partida 1 (Time 1 x Time 2) pronta."""
    keepers = [new_player(client, admin, f'Goleiro{i}', 'goleiro')['id'] for i in range(2)]
    line = [new_player(client, admin, f'Linha{i}')['id'] for i in range(10)]
    live = Live(client, admin)
    live.ok('create', {'players': keepers + line})
    live.ok('teams', {'groups': [[keepers[0], *line[:5]], [keepers[1], *line[5:]]]})
    live.ok('next', {'teams': [1, 2]})
    live.keepers, live.line = keepers, line
    return live
