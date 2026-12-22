"""Testes de segurança: CSRF, cabeçalhos, limites de tamanho e auditoria."""

from datetime import datetime, timezone

from sqlalchemy import select, update
from sqlalchemy.orm import Session

from backend.app.database import engine
from backend.app.models import AuditLog, LoginAttempt
from conftest import ADMIN, new_player

WRONG = {'username': ADMIN[0], 'password': 'senha-errada-1'}
RIGHT = {'username': ADMIN[0], 'password': ADMIN[1]}


def from_ip(ip):
    return {'X-Forwarded-For': f'1.1.1.1, {ip}'}  # só o último IP (do proxy) vale


def fail(client, times, ip='10.0.0.1'):
    for _ in range(times):
        assert client.post('/api/login', json=WRONG, headers=from_ip(ip)).status_code == 401


def test_bloqueio_e_por_ip_e_nao_trava_o_admin_em_outro_lugar(client, monkeypatch):
    monkeypatch.setenv('TRUST_PROXY', 'true')
    fail(client, 5)
    r = client.post('/api/login', json=RIGHT, headers=from_ip('10.0.0.1'))
    assert r.status_code == 429 and 0 < int(r.headers['retry-after']) <= 61
    assert client.post('/api/login', json=RIGHT, headers=from_ip('10.0.0.2')).status_code == 200


def test_ip_forjado_no_inicio_do_cabecalho_nao_burla_o_bloqueio(client, monkeypatch):
    monkeypatch.setenv('TRUST_PROXY', 'true')
    fail(client, 5)
    forged = {'X-Forwarded-For': '9.9.9.9, 10.0.0.1'}
    assert client.post('/api/login', json=RIGHT, headers=forged).status_code == 429


def test_espera_dobra_a_cada_nova_falha(client, monkeypatch):
    monkeypatch.setenv('TRUST_PROXY', 'true')
    fail(client, 5)
    with Session(engine) as s:  # simula o fim do primeiro bloqueio
        s.execute(update(LoginAttempt).values(until=datetime.now(timezone.utc)))
        s.commit()
    fail(client, 1)
    wait = int(client.post('/api/login', json=WRONG, headers=from_ip('10.0.0.1')).headers['retry-after'])
    assert 61 < wait <= 121


def test_teto_por_usuario_contra_muitos_ips(client, monkeypatch):
    monkeypatch.setenv('TRUST_PROXY', 'true')
    for i in range(50):
        fail(client, 1, ip=f'10.1.0.{i}')
    assert client.post('/api/login', json=RIGHT, headers=from_ip('10.2.0.1')).status_code == 429


def test_login_certo_zera_as_falhas(client, monkeypatch):
    monkeypatch.setenv('TRUST_PROXY', 'true')
    fail(client, 4)
    assert client.post('/api/login', json=RIGHT, headers=from_ip('10.0.0.1')).status_code == 200
    fail(client, 4)
    assert client.post('/api/login', json=RIGHT, headers=from_ip('10.0.0.1')).status_code == 200


def test_erro_de_validacao_nao_devolve_a_entrada(client):
    r = client.post('/api/login', json={'username': ADMIN[0], 'password': ['segredo-vazado']})
    assert r.status_code == 422
    assert 'segredo-vazado' not in r.text
    assert r.json() == {'detail': 'Dados inválidos', 'fields': ['password']}


def test_campos_inesperados_sao_recusados(client, admin):
    assert client.post('/api/login', json={**RIGHT, 'admin': True}).status_code == 422
    body = {'name': 'A', 'nickname': 'A', 'position': 'linha', 'role': 'admin'}
    assert client.post('/api/players', json=body, headers=admin).status_code == 422


def test_foto_precisa_ser_https_e_curta(client, admin):
    body = {'name': 'A', 'nickname': 'A', 'position': 'linha'}
    r = client.post('/api/players', json={**body, 'photo': 'http://exemplo.com/a.jpg'}, headers=admin)
    assert r.status_code == 422 and 'https://' in r.json()['detail']
    long = 'https://exemplo.com/' + 'a' * 2050
    assert client.post('/api/players', json={**body, 'photo': long}, headers=admin).status_code == 422


def test_cabecalhos_novos(client):
    r = client.get('/api/health')
    assert 'camera=()' in r.headers['permissions-policy']
    assert r.headers['cross-origin-opener-policy'] == 'same-origin'


def audit_rows(action):
    with Session(engine) as s:
        return [r.detail for r in s.scalars(select(AuditLog).where(AuditLog.action == action))]


def test_auditoria_registra_quem_desfez_e_o_lance_removido(night):
    night.ok('start')
    night.ok('goal', {'team': 1, 'author': night.line[0]})
    night.ok('undo', {'index': 0})
    (row,) = audit_rows('partida.undo')
    assert row['payload']['removed']['author'] == night.line[0]
    assert len(audit_rows('partida.goal')) == 1
    with Session(engine) as s:
        assert s.scalar(select(AuditLog.actor).where(AuditLog.action == 'partida.undo')) == ADMIN[0]


def test_zerar_temporada_guarda_copia_na_auditoria(client, night, admin):
    night.ok('start')
    night.ok('end')
    night.ok('close')
    versions = {str(night.state['id']): night.state['version']}
    r = client.post('/api/admin/reset', json={'confirmation': 'ZERAR', 'versions': versions}, headers=admin)
    assert r.status_code == 200 and client.get('/api/nights').json() == []
    (row,) = audit_rows('temporada.zerar')
    assert row['backup'][0]['id'] == night.state['id']
    assert len(row['backup'][0]['data']['matches']) == 1


def test_exportacao_exige_login_e_traz_tudo(client, night):
    r = client.get('/api/admin/export')
    assert 'attachment' in r.headers['content-disposition']
    data = r.json()
    assert len(data['players']) == 12 and data['players'][0]['name'].endswith('Completo')
    assert data['nights'][0]['id'] == night.state['id']
    client.cookies.clear()
    assert client.get('/api/admin/export').status_code == 401


def test_login_falho_fica_na_auditoria_sem_senha(client):
    fail(client, 1)
    (row,) = audit_rows('login.falhou')
    assert 'senha-errada-1' not in str(row)


def test_atualizar_jogador_registra_valor_anterior(client, admin):
    p = new_player(client, admin, 'Zico')
    body = {'name': 'Arthur', 'nickname': 'Galinho', 'position': 'linha'}
    client.put(f"/api/players/{p['id']}", json=body, headers=admin)
    (row,) = audit_rows('jogador.editar')
    assert row['before']['nickname'] == 'Zico'


def test_bloqueio_funciona_com_data_sem_fuso(client, monkeypatch):
    """O SQLite devolve datas sem fuso: o bloqueio precisa tratá-las como UTC."""
    from backend.app.security import digest, utc
    naive = datetime.now(timezone.utc).replace(tzinfo=None)
    assert utc(naive).tzinfo is timezone.utc
    monkeypatch.setenv('TRUST_PROXY', 'true')
    with Session(engine) as s:
        key = digest(f"ip|{ADMIN[0]}|10.0.0.1")
        s.add(LoginAttempt(key=key, count=5, until=naive.replace(year=naive.year + 1)))
        s.commit()
    r = client.post('/api/login', json=RIGHT, headers=from_ip('10.0.0.1'))
    assert r.status_code == 429 and int(r.headers['retry-after']) > 0
