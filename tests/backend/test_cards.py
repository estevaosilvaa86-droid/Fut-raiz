"""Testes de cartões: amarelo, vermelho, segundo amarelo e punição de 2 minutos encerrada por gol sofrido."""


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
    from sqlalchemy import select
    from sqlalchemy.orm import Session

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


# ---------- Punição do vermelho: 2 minutos ou até o time sofrer gol ----------


def start_backdated(night, seconds_ago=300):
    """Inicia a partida como se tivesse começado há `seconds_ago` segundos; devolve esse instante."""
    from test_live import age_running_match

    night.ok('start')
    age_running_match(seconds_ago)
    night.state = night.client.get('/api/live').json()
    return night.state['matches'][-1]['since']


def test_gol_sofrido_libera_o_expulso_e_o_cartao_continua(client, night):
    t0 = start_backdated(night)
    expulso = night.line[0]
    night.ok('card', {'team': 1, 'player': expulso, 'color': 'red'}, at=t0 + 10)
    assert night.send('goal', {'team': 1, 'author': expulso}, at=t0 + 20).status_code == 409  # ainda punido
    night.ok('goal', {'team': 2, 'author': night.line[5]}, at=t0 + 70)  # time 1 sofre gol com 1 min restante
    night.ok('goal', {'team': 1, 'author': expulso}, at=t0 + 71)  # liberado na hora
    assert [c['color'] for c in cards(night)] == ['red']
    night.ok('end', at=t0 + 72)
    rows = {r['id']: r for r in client.get('/api/rankings').json()['players']}
    assert rows[expulso]['red'] == 1


def test_gol_do_proprio_time_nao_libera(night):
    t0 = start_backdated(night)
    night.ok('card', {'team': 1, 'player': night.line[0], 'color': 'red'}, at=t0 + 10)
    night.ok('goal', {'team': 1, 'author': night.line[1]}, at=t0 + 30)
    assert night.send('goal', {'team': 1, 'author': night.line[0]}, at=t0 + 40).status_code == 409


def test_sem_gol_volta_apos_2_minutos(night):
    t0 = start_backdated(night)
    night.ok('card', {'team': 1, 'player': night.line[0], 'color': 'red'}, at=t0 + 10)
    assert night.send('goal', {'team': 1, 'author': night.line[0]}, at=t0 + 129).status_code == 409
    night.ok('goal', {'team': 1, 'author': night.line[0]}, at=t0 + 130)


def test_um_gol_libera_so_quem_tem_menos_tempo(night):
    t0 = start_backdated(night)
    primeiro, segundo = night.line[0], night.line[1]
    night.ok('card', {'team': 1, 'player': primeiro, 'color': 'red'}, at=t0 + 10)
    night.ok('card', {'team': 1, 'player': segundo, 'color': 'red'}, at=t0 + 50)
    night.ok('goal', {'team': 2, 'author': night.line[5]}, at=t0 + 60)
    assert night.send('goal', {'team': 1, 'author': segundo}, at=t0 + 61).status_code == 409
    night.ok('goal', {'team': 1, 'author': primeiro}, at=t0 + 62)


def test_desfazer_o_gol_sofrido_restaura_a_punicao(night):
    t0 = start_backdated(night)
    night.ok('card', {'team': 1, 'player': night.line[0], 'color': 'red'}, at=t0 + 10)
    night.ok('goal', {'team': 2, 'author': night.line[5]}, at=t0 + 30)
    night.ok('undo', {'index': 0}, at=t0 + 31)
    assert night.send('goal', {'team': 1, 'author': night.line[0]}, at=t0 + 40).status_code == 409


def test_amarelo_depois_de_voltar_do_vermelho_nao_e_segundo_amarelo(night):
    t0 = start_backdated(night)
    night.ok('card', {'team': 1, 'player': night.line[0], 'color': 'red'}, at=t0 + 10)
    night.ok('card', {'team': 1, 'player': night.line[0], 'color': 'yellow'}, at=t0 + 140)
    assert [c['color'] for c in cards(night)] == ['red', 'yellow']
