"""Testes de login, sessão e bloqueio de tentativas."""

from datetime import UTC

from conftest import ADMIN, login


def test_login_errado_responde_401_generico(client):
    r = client.post('/api/login', json={'username': ADMIN[0], 'password': 'errada-errada'})
    assert r.status_code == 401
    assert r.json()['detail'] == 'Credenciais inválidas'


def test_login_define_cookie_httponly_samesite_strict(client):
    r = client.post('/api/login', json={'username': ADMIN[0], 'password': ADMIN[1]})
    cookie = r.headers['set-cookie'].lower()
    assert 'httponly' in cookie and 'samesite=strict' in cookie
    assert len(r.json()['csrf']) == 64


def test_me_exige_sessao(client):
    assert client.get('/api/me').status_code == 401
    headers = login(client)
    assert client.get('/api/me').json()['csrf'] == headers['X-CSRF-Token']


def test_escrita_sem_csrf_e_recusada(client, admin):
    body = {'name': 'A', 'nickname': 'A', 'position': 'linha'}
    assert client.post('/api/players', json=body).status_code == 403
    assert client.post('/api/players', json=body, headers={'X-CSRF-Token': 'x' * 64}).status_code == 403


def test_logout_invalida_a_sessao_no_servidor(client, admin):
    token = client.cookies.get('session')
    assert client.post('/api/logout', headers=admin).status_code == 200
    client.cookies.set('session', token)
    assert client.get('/api/me').status_code == 401


def test_visitante_nao_escreve(client):
    assert client.post('/api/players', json={}).status_code in (401, 422)
    assert client.post('/api/live', json={'action': 'create'}).status_code == 401
    assert client.post('/api/admin/reset', json={'confirmation': 'ZERAR', 'versions': {}}).status_code == 401


def test_cabecalhos_de_seguranca(client):
    r = client.get('/api/health')
    assert r.json() == {'status': 'ok'}
    assert r.headers['x-frame-options'] == 'DENY'
    assert r.headers['x-content-type-options'] == 'nosniff'
    assert "frame-ancestors 'none'" in r.headers['content-security-policy']
    assert r.headers['cache-control'] == 'no-store'


def test_corpo_grande_e_recusado(client):
    r = client.post('/api/login', content=b'x' * 70000, headers={'content-type': 'application/json'})
    assert r.status_code == 413


def test_sessao_cai_depois_de_2_horas_sem_uso(client, admin):
    from datetime import datetime, timedelta

    from sqlalchemy import update
    from sqlalchemy.orm import Session

    from backend.app.database import engine
    from backend.app.models import Auth

    assert client.get('/api/me').status_code == 200
    with Session(engine) as s:
        s.execute(update(Auth).values(last_seen=datetime.now(UTC) - timedelta(hours=1)))
        s.commit()
    assert client.get('/api/me').status_code == 200  # uso renova o prazo
    with Session(engine) as s:
        s.execute(update(Auth).values(last_seen=datetime.now(UTC) - timedelta(hours=2, minutes=1)))
        s.commit()
    assert client.get('/api/me').status_code == 401
    assert client.get('/api/players').status_code == 200  # visitante continua vendo
