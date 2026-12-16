// Testes das regras de exibição em frontend/js/metrics.js. Rodar: node --test tests/
import test from 'node:test';
import assert from 'node:assert/strict';
import {levelProgress, rankByXp, secondsLeft, elapsedSeconds, penaltyLeft} from '../frontend/js/metrics.js';

test('progresso de nível reinicia na promoção e fica completo no máximo', () => {
  const before = levelProgress(299);
  assert.equal(before.current.name, 'Bronze');
  assert.equal(before.next.name, 'Prata');
  assert.equal(before.remaining, 1);

  const promoted = levelProgress(300);
  assert.equal(promoted.current.name, 'Prata');
  assert.equal(promoted.pct, 0);
  assert.equal(promoted.remaining, 500);

  const max = levelProgress(3100);
  assert.deepEqual([max.current.name, max.next, max.pct, max.remaining], ['Lenda', null, 100, 0]);
});

test('XP inválido é tratado como zero', () => {
  for (const xp of [-1, NaN, undefined, null]) {
    const p = levelProgress(xp);
    assert.deepEqual([p.current.name, p.next.name, p.pct, p.remaining], ['Bronze', 'Prata', 0, 300]);
  }
});

test('ranking de XP ignora quem não jogou e desempata pelo apelido', () => {
  const rows = [
    {id: 1, nickname: 'Zeca', xp: 60, games: 2},
    {id: 2, nickname: 'Ana', xp: 60, games: 2},
    {id: 3, nickname: 'Bia', xp: 90, games: 3},
    {id: 4, nickname: 'Novato', xp: 0, games: 0}
  ];
  assert.deepEqual(rankByXp(rows).map(p => p.nickname), ['Bia', 'Ana', 'Zeca']);
  assert.equal(rows.length, 4, 'não altera a lista original');
});

test('relógio respeita pausa, frações, desvio e o fim do tempo', () => {
  const match = {status: 'running', elapsed: 60, since: 100};
  assert.equal(secondsLeft(match, 101.7), 359);
  assert.equal(secondsLeft(match, 99), 360, 'hora anterior ao início não soma tempo');
  assert.equal(secondsLeft(match, 500), 0);
  assert.equal(secondsLeft({...match, status: 'paused'}, 500), 360);
  assert.equal(secondsLeft({...match, since: null}, 500), 360, 'rodando sem início registrado não conta');
  assert.equal(elapsedSeconds(match, 130), 90);
});

test('punição de cartão vermelho dura 2 minutos de jogo', () => {
  const match = {cards: [
    {team: 1, color: 'yellow', second: 10},
    {team: 1, color: 'red', second: 30},
    {team: 2, color: 'red', second: 0}
  ]};
  assert.equal(penaltyLeft(match, 1, 30), 120);
  assert.equal(penaltyLeft(match, 1, 100.5), 50);
  assert.equal(penaltyLeft(match, 1, 150), 0);
  assert.equal(penaltyLeft(match, 2, 200), 0);
  assert.equal(penaltyLeft({}, 1, 0), 0);
  assert.equal(penaltyLeft({cards: [{team: 1, color: 'yellow', second: 0}]}, 1, 0), 0);
});
