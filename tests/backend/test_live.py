"""Testes da partida ao vivo: relógio, gols, fim por tempo ou por 2 gols e fila offline."""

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


def fill_receipts(total):
    """Simula uma noite longa: grava recibos de comandos antigos direto no banco."""
    from sqlalchemy import select
    from sqlalchemy.orm import Session

    from backend.app.database import engine
    from backend.app.models import Night

    with Session(engine) as s:
        night = s.scalar(select(Night))
        data = dict(night.data)
        data['_receipts'] = {str(uuid.UUID(int=i)): 'x' for i in range(total)}
        night.data = data
        s.commit()


def test_noite_cheia_de_recibos_ainda_encerra_e_fecha(night):
    night.ok('start')
    fill_receipts(5000)
    night.ok('end')
    night.ok('close')


def test_comando_antigo_sem_recibo_nao_e_aplicado_de_novo(night):
    night.ok('start')
    body = dict(night_id=night.state['id'], command_id=str(uuid.uuid4()), at=time.time(), version=night.state['version'])
    night.ok('goal', {'team': 1, 'author': night.line[0]}, **body)
    night.ok('pause')
    fill_receipts(5000)  # o recibo do gol foi descartado
    assert night.send('goal', {'team': 1, 'author': night.line[0]}, **body).status_code == 409
    assert len(match(night)['events']) == 1


def test_recibos_ficam_limitados(client, night):
    from backend.app.routes.live import MAX_RECEIPTS, RECEIPTS_AFTER_CLOSE

    night.ok('start')
    fill_receipts(MAX_RECEIPTS)
    night.ok('pause')
    assert len(raw_night()['_receipts']) == MAX_RECEIPTS
    night.ok('end')
    night.ok('close')
    receipts = raw_night()['_receipts']
    assert len(receipts) == RECEIPTS_AFTER_CLOSE


def raw_night():
    from sqlalchemy import select
    from sqlalchemy.orm import Session

    from backend.app.database import engine
    from backend.app.models import Night

    with Session(engine) as s:
        return s.scalar(select(Night)).data


def age_running_match(seconds):
    """Faz a partida em andamento parecer ter começado há `seconds` segundos."""
    from sqlalchemy import select
    from sqlalchemy.orm import Session

    from backend.app.database import engine
    from backend.app.models import Night

    with Session(engine) as s:
        night = s.scalar(select(Night))
        data = dict(night.data)
        data['matches'][-1]['since'] -= seconds
        data['_last_at'] = data['matches'][-1]['since']
        night.data = data
        s.commit()


def test_fim_por_tempo_e_igual_em_todas_as_leituras_e_marcado_provisorio(client, night):
    night.ok('start')
    night.ok('goal', {'team': 1, 'author': night.line[0]})
    age_running_match(500)
    live = client.get('/api/live').json()
    nights = client.get('/api/nights').json()
    ranking = client.get('/api/rankings').json()
    profile = client.get(f'/api/players/{night.line[0]}/profile').json()
    for m in (live['matches'][-1], nights[0]['matches'][-1]):
        assert (m['status'], m['reason'], m['provisional']) == ('finished', 'time', True)
    assert live['expiry_pending'] is True
    assert ranking['provisional'] is True and profile['provisional'] is True
    assert {r['id']: r for r in ranking['players']}[night.line[0]]['xp'] == 40
    assert profile['history'][0]['result'] == 'Vitória'
    night.ok('expire')  # o admin confirma; o resultado deixa de ser provisório
    assert 'provisional' not in client.get('/api/nights').json()[0]['matches'][-1]
    assert client.get('/api/rankings').json()['provisional'] is False


def test_comando_offline_anterior_ao_fim_ainda_entra(client, night):
    night.ok('start')
    started = night.state['matches'][-1]['since']
    age_running_match(500)
    client.get('/api/live')  # a leitura não grava o fim
    night.ok('goal', {'team': 1, 'author': night.line[0]}, at=started - 500 + 410)
    assert match(night)['events'][0]['second'] == 410


def history_fix(client, admin, night_id, **change):
    version = next(n for n in client.get('/api/nights').json() if n['id'] == night_id)['version']
    return client.post(f'/api/admin/history/{night_id}', json={'version': version, 'match': 0, **change}, headers=admin)


def test_corrigir_lance_preserva_fim_por_tempo(client, admin, night):
    night.ok('start')
    night.ok('goal', {'team': 1, 'author': night.line[0]})
    age_running_match(500)
    night.ok('expire')
    night.ok('close')
    r = history_fix(client, admin, night.state['id'], action='edit', index=0, team=1, author=night.line[1])
    assert r.status_code == 200
    assert client.get('/api/nights').json()[0]['matches'][0]['reason'] == 'time'


def test_corrigir_historico_ajusta_motivo_dos_gols(client, admin, night):
    night.ok('start')
    night.ok('goal', {'team': 1, 'author': night.line[0]})
    night.ok('goal', {'team': 1, 'author': night.line[1]})
    night.ok('close')
    nid = night.state['id']
    assert history_fix(client, admin, nid, action='undo', index=1).status_code == 200
    assert client.get('/api/nights').json()[0]['matches'][0]['reason'] == 'manual'  # não foi mais decidida por gols
    assert history_fix(client, admin, nid, action='goal', team=1, author=night.line[1]).status_code == 200
    assert client.get('/api/nights').json()[0]['matches'][0]['reason'] == 'goals'


def test_regra_de_reabertura(night):
    night.ok('start')
    night.ok('goal', {'team': 1, 'author': night.line[0]})
    night.ok('goal', {'team': 1, 'author': night.line[1]})
    night.ok('edit', {'index': 1, 'team': 1, 'author': night.line[2]})  # corrigir mantendo 2 gols: segue encerrada
    assert (match(night)['status'], match(night)['reason']) == ('finished', 'goals')
    night.ok('next', {'teams': [1, 2]})  # depois da próxima partida, a anterior não muda mais pelo ao vivo
    assert night.send('undo', {'index': 0}).status_code == 409
    assert len(night.state['matches'][0]['events']) == 2


def test_desfazer_em_partida_encerrada_por_tempo_ou_manual_nao_reabre(night):
    night.ok('start')
    night.ok('goal', {'team': 1, 'author': night.line[0]})
    night.ok('end')
    night.ok('undo', {'index': 0})
    assert (match(night)['status'], match(night)['reason']) == ('finished', 'manual')


def test_historico_paginado(client, admin):
    from sqlalchemy.orm import Session

    from backend.app.database import engine
    from backend.app.match import new_night
    from backend.app.models import Night

    with Session(engine) as s:
        for i in range(25):
            data = new_night([], f'2026-01-{i + 1:02d}T00:00:00+00:00')
            data['closed'] = True
            s.add(Night(data=data))
        s.commit()
    first = client.get('/api/nights?limit=10').json()
    assert [n['id'] for n in first] == list(range(25, 15, -1))
    rest = client.get(f'/api/nights?limit=10&before={first[-1]["id"]}').json()
    assert [n['id'] for n in rest] == list(range(15, 5, -1))
    assert len(client.get('/api/nights').json()) == 25  # sem limit: todas (tela do admin)
    assert client.get('/api/nights?limit=0').status_code == 422
    assert client.get('/api/nights?limit=101').status_code == 422


def test_integridade_aponta_referencias_quebradas(night):
    from backend.app.match import integrity_problems

    broken = {**night.state, 'queue': [99], 'teams': [*night.state['teams'][:1], {'id': 2, 'players': [999]}]}
    problems = integrity_problems(broken)
    assert 'fila com time inexistente' in problems and 'time 2 com jogador fora do elenco' in problems
