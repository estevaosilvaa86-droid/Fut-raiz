"""Testes de cadastro e edição de jogadores."""

from conftest import new_player


def test_visitante_ve_apelido_no_lugar_do_nome_e_ve_a_foto(client, admin):
    new_player(client, admin, 'Zico', photo='https://exemplo.com/zico.jpg')
    client.cookies.clear()
    row = client.get('/api/players').json()[0]
    assert row['name'] == 'Zico'
    assert row['photo'] == 'https://exemplo.com/zico.jpg'


def test_admin_ve_nome_completo(client, admin):
    new_player(client, admin, 'Zico')
    assert client.get('/api/players').json()[0]['name'] == 'Zico Completo'


def test_cadastro_valida_campos(client, admin):
    bad = [
        {'name': '', 'nickname': 'A', 'position': 'linha'},
        {'name': '  ', 'nickname': 'A', 'position': 'linha'},
        {'name': 'A', 'nickname': 'A', 'position': 'atacante'},
        {'name': 'A' * 101, 'nickname': 'A', 'position': 'linha'},
        {'name': 'A', 'nickname': 'A', 'position': 'linha', 'photo': 'não é url'},
    ]
    for body in bad:
        assert client.post('/api/players', json=body, headers=admin).status_code == 422, body


def test_edicao_de_jogador(client, admin):
    p = new_player(client, admin, 'Zico')
    body = {'name': 'Arthur', 'nickname': 'Galinho', 'position': 'linha', 'active': False}
    r = client.put(f'/api/players/{p["id"]}', json=body, headers=admin)
    assert r.json()['nickname'] == 'Galinho' and r.json()['active'] is False
    assert client.put('/api/players/999', json=body, headers=admin).status_code == 404


def test_perfil_publico(client, admin):
    p = new_player(client, admin, 'Zico')
    client.cookies.clear()
    r = client.get(f'/api/players/{p["id"]}/profile')
    assert r.status_code == 200 and r.json()['name'] == 'Zico'
    assert client.get('/api/players/999/profile').status_code == 404
