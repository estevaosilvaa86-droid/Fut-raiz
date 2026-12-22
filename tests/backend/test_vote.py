"""Testes do melhor da noite: votação por link, um voto por celular, janela de 2 h e XP."""

from sqlalchemy.orm import Session

from backend.app.database import engine
from backend.app.models import Night
from backend.app.stats import XP_MVP


def closed_night(night, scorer=None):
    """Joga a partida 1 (com um gol de scorer, se houver) e encerra a noite."""
    night.ok('start')
    if scorer:
        night.ok('goal', {'team': 1, 'author': scorer})
    night.ok('end')
    night.ok('close')
    return night.state['id']


def vote(client, night_id, player):
    client.cookies.delete('voter')  # cada chamada é um celular diferente
    return client.post(f'/api/nights/{night_id}/vote', json={'player': player})


def end_window(night_id):
    with Session(engine) as s:
        n = s.get(Night, night_id)
        n.data = {**n.data, 'vote_until': 0}
        s.commit()


def rows(client):
    return {r['id']: r for r in client.get('/api/rankings').json()['players']}


def test_votar_e_resultado_so_depois_de_fechar(client, night):
    nid = closed_night(night)
    r = vote(client, nid, night.line[0])
    assert r.status_code == 200, r.text
    assert r.json()['voted'] is True and r.json()['open'] is True
    assert r.json()['winners'] == [] and r.json()['total'] == 1  # contagem oculta enquanto vota
    assert rows(client)[night.line[0]]['mvp'] == 0
    end_window(nid)
    mvp = client.get('/api/nights').json()[0]['mvp']
    assert mvp['winners'] == [night.line[0]] and mvp['open'] is False
    row = rows(client)[night.line[0]]
    assert row['mvp'] == 1 and row['xp'] == XP_MVP


def test_mesmo_celular_nao_vota_duas_vezes(client, night):
    nid = closed_night(night)
    assert vote(client, nid, night.line[0]).status_code == 200
    r = client.post(f'/api/nights/{nid}/vote', json={'player': night.line[1]})  # mesmo cookie
    assert r.status_code == 409
    assert client.get(f'/api/nights/{nid}/vote').json()['voted'] is True


def test_candidato_de_fora_e_votacao_fechada(client, night, admin):
    nid = closed_night(night)
    assert vote(client, nid, 999).status_code == 409
    r = client.post(f'/api/admin/vote/{nid}/close', headers=admin)
    assert r.status_code == 200, r.text
    assert vote(client, nid, night.line[0]).status_code == 409
    assert client.post(f'/api/admin/vote/{nid}/close', headers=admin).status_code == 409


def test_encerrar_votacao_exige_admin(client, night, admin):
    nid = closed_night(night)
    client.cookies.delete('session')
    assert client.post(f'/api/admin/vote/{nid}/close').status_code in (401, 403)


def test_empate_desempata_pelo_xp_da_noite(client, night):
    nid = closed_night(night, scorer=night.line[1])
    for player in (night.line[0], night.line[1]):
        vote(client, nid, player)
    end_window(nid)
    assert client.get('/api/nights').json()[0]['mvp']['winners'] == [night.line[1]]


def test_empate_tambem_no_xp_todos_levam(client, night):
    nid = closed_night(night)
    for player in (night.line[0], night.line[1]):
        vote(client, nid, player)
    end_window(nid)
    winners = client.get('/api/nights').json()[0]['mvp']['winners']
    assert winners == sorted([night.line[0], night.line[1]])


def test_noite_sem_votacao(client, night):
    nid = night.state['id']  # noite aberta: ainda sem votação
    assert client.get(f'/api/nights/{nid}/vote').status_code == 404
    assert client.get('/api/nights').json()[0]['mvp'] is None


def test_zerar_temporada_apaga_votos(client, night, admin):
    nid = closed_night(night)
    vote(client, nid, night.line[0])
    versions = {str(n['id']): n['version'] for n in client.get('/api/nights').json()}
    assert client.post('/api/admin/reset', json={'confirmation': 'ZERAR', 'versions': versions}, headers=admin).status_code == 200
    assert client.get('/api/admin/export', headers=admin).json()['mvp_votes'] == []
