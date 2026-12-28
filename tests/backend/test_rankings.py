"""Testes de ranking, XP, níveis e perfil."""

from datetime import date

from conftest import new_player

from backend.app.stats import calculate


def test_xp_gol_assistencia_vitoria(client, night):
    night.ok('start')
    night.ok('goal', {'team': 1, 'author': night.line[0], 'assist': night.line[1]})
    night.ok('end')
    rows = {r['id']: r for r in client.get('/api/rankings').json()['players']}
    assert rows[night.line[0]]['xp'] == 30 + 10
    assert rows[night.line[1]]['xp'] == 20 + 10
    assert rows[night.line[5]]['xp'] == 0
    assert rows[night.keepers[1]]['conceded'] == 1
    assert rows[night.keepers[0]]['clean'] == 1


def test_gol_contra_nao_da_xp_ao_autor(client, night):
    night.ok('start')
    night.ok('goal', {'team': 1, 'author': night.line[5], 'own': True})
    night.ok('end')
    rows = {r['id']: r for r in client.get('/api/rankings').json()['players']}
    assert rows[night.line[5]]['goals'] == 0


def test_partida_em_andamento_nao_conta(client, night):
    night.ok('start')
    night.ok('goal', {'team': 1, 'author': night.line[0]})
    rows = {r['id']: r for r in client.get('/api/rankings').json()['players']}
    assert rows[night.line[0]]['xp'] == 0


def test_limites_de_nivel():
    def level(goals):
        night = {
            'date': '2026-01-01T00:00:00+00:00',
            'players': [{'id': 1, 'name': 'A', 'position': 'linha'}],
            'teams': [{'id': 1, 'players': [1]}, {'id': 2, 'players': []}],
            'matches': [
                {
                    'teams': [1, 2],
                    'status': 'finished',
                    'events': [{'team': 1, 'author': 1, 'assist': None, 'own': False}] * goals,
                }
            ],
        }
        players = [{'id': 1, 'nickname': 'A', 'position': 'linha'}]
        return calculate([night], players, 'all', date(2026, 1, 1))[0]['level']

    # vitória vale 10: 9 gols + vitória = 280; 10 gols = 310
    assert level(9) == 'Bronze'
    assert level(10) == 'Prata'
    assert level(27) == 'Ouro'
    assert level(50) == 'Diamante'
    assert level(100) == 'Lenda'


def test_periodo_invalido(client):
    assert client.get('/api/rankings?period=decada').status_code == 422


def test_goleiro_que_virou_linha_mantem_gols_sofridos(client, night, admin):
    night.ok('start')
    night.ok('goal', {'team': 1, 'author': night.line[0]})
    night.ok('end')
    keeper = night.keepers[1]

    def row():
        return {r['id']: r for r in client.get('/api/rankings').json()['players']}[keeper]

    assert (row()['conceded'], row()['keeper_games']) == (1, 1)
    body = {'name': 'Goleiro1 Completo', 'nickname': 'Goleiro1', 'position': 'linha'}
    assert client.put(f'/api/players/{keeper}', json=body, headers=admin).status_code == 200
    assert (row()['conceded'], row()['keeper_games'], row()['average']) == (1, 1, 1.0)


def test_media_do_goleiro_usa_so_os_jogos_no_gol():
    def night(position, conceded):
        return {
            'date': '2026-01-01T00:00:00+00:00',
            'players': [{'id': 1, 'name': 'A', 'position': position}, {'id': 2, 'name': 'B', 'position': 'linha'}],
            'teams': [{'id': 1, 'players': [1]}, {'id': 2, 'players': [2]}],
            'matches': [
                {
                    'teams': [1, 2],
                    'status': 'finished',
                    'events': [{'team': 2, 'author': 2, 'assist': None, 'own': False}] * conceded,
                }
            ],
        }

    players = [{'id': 1, 'nickname': 'A', 'position': 'linha'}, {'id': 2, 'nickname': 'B', 'position': 'linha'}]
    row = calculate([night('goleiro', 2), night('linha', 1)], players, 'all', date(2026, 1, 1))[0]
    assert (row['games'], row['keeper_games'], row['conceded'], row['clean'], row['average']) == (2, 1, 2, 0, 2.0)


def test_conquistas_no_perfil(client, night):
    night.ok('start')
    night.ok('goal', {'team': 1, 'author': night.line[0], 'assist': night.line[1]})
    night.ok('goal', {'team': 1, 'author': night.line[0], 'assist': night.line[1]})  # 2 gols: fim da partida
    medals = {a['key']: a for a in client.get(f'/api/players/{night.line[0]}/profile').json()['achievements']}
    assert medals['doblete']['earned'] is True
    assert medals['gols-10'] == {**medals['gols-10'], 'earned': False, 'progress': 2, 'goal': 10}
    assert 'paredao-10' not in medals  # medalha de goleiro só para quem já foi goleiro
    keeper = {a['key']: a for a in client.get(f'/api/players/{night.keepers[0]}/profile').json()['achievements']}
    assert keeper['paredao-10']['progress'] == 1
    garcom = {a['key']: a for a in client.get(f'/api/players/{night.line[1]}/profile').json()['achievements']}
    assert garcom['garcom']['earned'] is True


def test_ranking_traz_a_foto_do_jogador(client, admin):
    player = new_player(client, admin, 'Zico', photo='https://exemplo.com/zico.jpg')
    rows = {r['id']: r for r in client.get('/api/rankings').json()['players']}
    assert rows[player['id']]['photo'] == 'https://exemplo.com/zico.jpg'
