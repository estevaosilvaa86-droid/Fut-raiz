"""Concorrência real só existe no Postgres (trava + versão). Rode com TEST_DATABASE_URL apontando para um."""

import time
import uuid
from concurrent.futures import ThreadPoolExecutor
from threading import Barrier

import pytest

from backend.app.database import engine

pytestmark = pytest.mark.skipif(engine.dialect.name != 'postgresql', reason='precisa do Postgres (TEST_DATABASE_URL)')


def send_together(night, bodies):
    barrier = Barrier(len(bodies))

    def send(body):
        barrier.wait(timeout=5)
        return night.client.post('/api/live', json=body, headers=night.headers)

    with ThreadPoolExecutor(len(bodies)) as pool:
        return list(pool.map(send, bodies))


def goal_body(night, author, command_id=None):
    return {
        'action': 'goal',
        'version': night.state['version'],
        'night_id': night.state['id'],
        'command_id': command_id or str(uuid.uuid4()),
        'at': time.time(),
        'payload': {'team': 1, 'author': author},
    }


def test_dois_gols_diferentes_ao_mesmo_tempo(client, night):
    night.ok('start')
    version = night.state['version']
    replies = send_together(night, [goal_body(night, night.line[0]), goal_body(night, night.line[1])])
    assert sorted(r.status_code for r in replies) == [200, 409]
    state = client.get('/api/live').json()
    assert len(state['matches'][-1]['events']) == 1 and state['version'] == version + 1


def test_mesmo_gol_reenviado_ao_mesmo_tempo(client, night):
    night.ok('start')
    version = night.state['version']
    body = goal_body(night, night.line[0], str(uuid.uuid4()))
    replies = send_together(night, [body, body])
    assert [r.status_code for r in replies] == [200, 200]
    state = client.get('/api/live').json()
    assert len(state['matches'][-1]['events']) == 1 and state['version'] == version + 1
