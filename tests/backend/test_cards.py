def cards(live):
    return live.state['matches'][-1]['cards']


def test_amarelo_e_vermelho(night):
    night.ok('start')
    night.ok('card', {'team': 1, 'player': night.line[0], 'color': 'yellow'})
    night.ok('card', {'team': 2, 'player': night.line[5], 'color': 'red'})
    assert [c['color'] for c in cards(night)] == ['yellow', 'red']
    assert cards(night)[1]['second_yellow'] is False


def test_segundo_amarelo_vira_vermelho(night):
    night.ok('start')
    night.ok('card', {'team': 1, 'player': night.line[0], 'color': 'yellow'})
    night.ok('card', {'team': 1, 'player': night.line[0], 'color': 'yellow'})
    last = cards(night)[-1]
    assert last['color'] == 'red' and last['second_yellow'] is True


def test_expulso_nao_recebe_cartao_nem_marca(night):
    night.ok('start')
    night.ok('card', {'team': 1, 'player': night.line[0], 'color': 'red'})
    assert night.send('card', {'team': 1, 'player': night.line[0], 'color': 'yellow'}).status_code == 409
    assert night.send('goal', {'team': 1, 'author': night.line[0]}).status_code == 409
    assert night.send('goal', {'team': 1, 'author': night.line[1], 'assist': night.line[0]}).status_code == 409


def test_cartao_validado(night):
    assert night.send('card', {'team': 1, 'player': night.line[0], 'color': 'yellow'}).status_code == 409  # partida não iniciada
    night.ok('start')
    assert night.send('card', {'team': 1, 'player': night.line[5], 'color': 'yellow'}).status_code == 409  # jogador do outro time
    assert night.send('card', {'team': 1, 'player': night.line[0], 'color': 'azul'}).status_code == 409
    assert night.send('card', {'team': 1, 'player': night.line[0], 'color': 'red', 'x': 1}).status_code == 422


def test_desfazer_cartao_registra_auditoria(night):
    from test_security import audit_rows
    night.ok('start')
    night.ok('card', {'team': 1, 'player': night.line[0], 'color': 'red'})
    night.ok('uncard', {'index': 0})
    assert cards(night) == []
    assert audit_rows('partida.uncard')[0]['payload']['removed']['player'] == night.line[0]
    night.ok('goal', {'team': 1, 'author': night.line[0]})  # voltou a poder jogar
    assert night.send('uncard', {'index': 5}).status_code == 409


def test_cartao_nao_mexe_no_placar_e_entra_no_ranking(client, night):
    night.ok('start')
    night.ok('card', {'team': 1, 'player': night.line[0], 'color': 'yellow'})
    night.ok('card', {'team': 1, 'player': night.line[0], 'color': 'yellow'})
    night.ok('card', {'team': 2, 'player': night.line[5], 'color': 'yellow'})
    assert night.state['matches'][-1]['events'] == []
    night.ok('end')
    rows = {r['id']: r for r in client.get('/api/rankings').json()['players']}
    assert (rows[night.line[0]]['yellow'], rows[night.line[0]]['red']) == (1, 1)
    assert rows[night.line[5]]['yellow'] == 1
    assert rows[night.line[0]]['xp'] == 0


def test_partidas_antigas_sem_cartoes_continuam_funcionando(client, night):
    from sqlalchemy.orm import Session
    from sqlalchemy import select
    from backend.app.database import Base, engine
    night.ok('start')
    night.ok('end')
    Night = Base.metadata.tables['futsal_nights']
    with Session(engine) as s:
        data = s.execute(select(Night.c.data)).scalar()
        for m in data['matches']:
            m.pop('cards', None)
        s.execute(Night.update().values(data=data))
        s.commit()
    assert client.get('/api/rankings').status_code == 200
    night.state = client.get('/api/live').json()
    night.ok('next', {'teams': [1, 2]})
    night.ok('start')
    night.ok('card', {'team': 1, 'player': night.line[0], 'color': 'yellow'})
