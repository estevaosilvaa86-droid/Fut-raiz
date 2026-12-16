import time
import uuid

from conftest import Live, new_player


def match(live):
    return live.state['matches'][-1]


def test_noite_exige_goleiros_e_linha_suficientes(client, admin):
    ids = [new_player(client, admin, f'L{i}')['id'] for i in range(3)]
    r = Live(client, admin).send('create', {'players': ids})
    assert r.status_code == 409


def test_fluxo_da_partida(night):
    assert match(night)['status'] == 'ready'
    assert night.send('pause').status_code == 409
    assert night.ok('start') and match(night)['status'] == 'running'
    assert night.ok('pause') and match(night)['status'] == 'paused'
    assert night.send('goal', {'team': 1, 'author': night.line[0]}).status_code == 409
    assert night.ok('resume') and match(night)['status'] == 'running'
    night.ok('end')
    assert match(night)['status'] == 'finished' and match(night)['reason'] == 'manual'


def test_dois_gols_encerram_e_desfazer_reabre(night):
    night.ok('start')
    night.ok('goal', {'team': 1, 'author': night.line[0], 'assist': night.line[1]})
    night.ok('goal', {'team': 1, 'author': night.line[1]})
    assert match(night)['status'] == 'finished' and match(night)['reason'] == 'goals'
    night.ok('undo', {'index': 1})
    assert match(night)['status'] == 'paused' and len(match(night)['events']) == 1


def test_gol_contra_e_assistencia_validados(night):
    night.ok('start')
    assert night.send('goal', {'team': 1, 'author': night.line[5]}).status_code == 409
    assert night.send('goal', {'team': 1, 'author': night.line[0], 'assist': night.line[0]}).status_code == 409
    night.ok('goal', {'team': 1, 'author': night.line[5], 'own': True})
    assert match(night)['events'][0]['own'] is True


def test_comando_repetido_e_idempotente(night):
    night.ok('start')
    body = dict(night_id=night.state['id'], command_id=str(uuid.uuid4()), at=time.time())
    night.ok('goal', {'team': 1, 'author': night.line[0]}, **body)
    version = night.state['version']
    again = night.send('goal', {'team': 1, 'author': night.line[0]}, **{**body, 'version': version - 1})
    assert again.status_code == 200 and len(match(night)['events']) == 1


def test_versao_desatualizada_e_recusada(night):
    r = night.send('start', version=night.state['version'] - 1)
    assert r.status_code == 409


def test_campos_desconhecidos_no_comando(night):
    assert night.send('start', {'hack': 1}).status_code == 422
    assert night.send('start', extra=1).status_code == 422


def test_horario_fora_da_janela(night):
    assert night.send('start', at=time.time() + 60).status_code == 409


def test_leitura_publica_do_ao_vivo(client, night):
    client.cookies.clear()
    r = client.get('/api/live').json()
    assert r['id'] == night.state['id'] and '_receipts' not in r and 'server_time' in r


def test_encerrar_noite_e_historico(client, night):
    night.ok('start')
    night.ok('end')
    night.ok('close')
    nights = client.get('/api/nights').json()
    assert nights[0]['closed'] is True and len(nights[0]['matches']) == 1
