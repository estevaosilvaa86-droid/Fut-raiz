// Testes das regras de exibição em frontend/js/metrics.js. Rodar: node --test 'tests/frontend/*.test.mjs'
import test from 'node:test';
import assert from 'node:assert/strict';
import {levelProgress, rankByXp, secondsLeft, elapsedSeconds, penaltyLeft, punished, nightSummary} from '../../frontend/js/metrics.js';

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

test('gol sofrido encerra a punição de quem tem menos tempo restante', () => {
  const match = {
    cards: [{team: 1, player: 7, color: 'red', second: 10}, {team: 1, player: 8, color: 'red', second: 50}],
    events: [{team: 1, second: 20}, {team: 2, second: 60}]
  };
  assert.deepEqual([...punished(match, 61)], [8]);
  assert.equal(penaltyLeft(match, 1, 61), 109);
  assert.deepEqual([...punished(match, 170)], []);
  match.events.push({team: 2, second: 80});
  assert.equal(penaltyLeft(match, 1, 81), 0);
});

test('resumo da noite gera o mesmo texto para quadra e histórico', () => {
  const night = {
    date: '2026-12-21T22:00:00-04:00',
    players: [{id: 1, name: 'Ana', position: 'linha'}, {id: 2, name: 'Bia', position: 'linha'}],
    teams: [{id: 1, name: 'Time 1', players: [1]}, {id: 2, name: 'Time 2', players: [2]}],
    matches: [
      {teams: [1, 2], status: 'finished', events: [{team: 1, author: 1, assist: null, own: false}]},
      {teams: [1, 2], status: 'running', events: [{team: 2, author: 2, assist: null, own: false}]}
    ]
  };
  const {results, text} = nightSummary(night);
  assert.deepEqual(results, [{a: 1, b: 2, sa: 1, sb: 0}]);
  assert.match(text, /^\*FUT-RAIZ \| RESUMO DA NOITE\*\n21\/12\/2026\n\n\*Resultados\*\nTime 1 1 × 0 Time 2\n\n\*Destaques\*\nArtilharia: Ana — 1/);
  night.mvp = {open: false, winners: [2], total: 3};
  assert.equal(nightSummary(night).highlights[0], 'Melhor da noite: Bia');
  night.mvp = {open: true, winners: [], total: 1};
  assert.ok(!nightSummary(night).text.includes('Melhor da noite'));
  assert.ok(!nightSummary(night).text.includes('Doblete'));
  night.matches[0].events.push({team: 1, author: 1, assist: null, own: false});
  assert.equal(nightSummary(night).highlights.at(-1), 'Doblete: Ana');
});

test('card de imagem: uma coluna até 8 partidas, duas acima, e limite de linhas', async () => {
  const {cardLayout} = await import('../../frontend/js/share-card.js');
  assert.deepEqual([cardLayout(6, 4).columns, cardLayout(6, 4).rowH], [1, 86]);
  assert.equal(cardLayout(9, 4).columns, 2);
  const longa = cardLayout(30, 4);
  assert.deepEqual([longa.shown, longa.hidden], [24, 6]);
  assert.ok(longa.rowH * Math.ceil(longa.shown / 2) <= longa.bottom - 400, 'as linhas cabem na área');
});
