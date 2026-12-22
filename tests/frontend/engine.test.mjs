// Testes da simulação local das regras (frontend/js/live/engine.js), que a quadra usa sem internet.
import test from 'node:test';
import assert from 'node:assert/strict';
import {localApply} from '../../frontend/js/live/engine.js';

const night = () => ({
  version: 1,
  closed: false,
  queue: [3],
  teams: [{id: 1, players: [10, 11]}, {id: 2, players: [20, 21]}, {id: 3, players: [30, 31]}],
  matches: [{teams: [1, 2], events: [], cards: [], status: 'ready', elapsed: 0, since: null, reason: null}],
});
const run = (state, action, payload = {}, at = 1000) => localApply(state, {action, payload, at});
const goal = (team, author) => ({team, author, assist: null, own: false});

test('iniciar, pausar e retomar contam o tempo de jogo', () => {
  let x = run(night(), 'start', {}, 1000);
  x = run(x, 'pause', {}, 1030);
  assert.deepEqual([x.matches[0].status, x.matches[0].elapsed], ['paused', 30]);
  x = run(x, 'resume', {}, 2000);
  assert.equal(x.matches[0].status, 'running');
  assert.equal(x.version, 4);
});

test('o segundo gol do mesmo time encerra a partida; desfazer reabre pausada', () => {
  let x = run(night(), 'start');
  x = run(x, 'goal', goal(1, 10), 1010);
  x = run(x, 'goal', goal(1, 11), 1020);
  assert.deepEqual([x.matches[0].status, x.matches[0].reason], ['finished', 'goals']);
  x = run(x, 'undo', {index: 1});
  assert.equal(x.matches[0].status, 'paused');
});

test('aos 7 minutos a partida termina por tempo antes do próximo comando', () => {
  const x = run(run(night(), 'start', {}, 0), 'expire', {}, 500);
  assert.deepEqual([x.matches[0].status, x.matches[0].reason, x.matches[0].elapsed], ['finished', 'time', 420]);
});

test('segundo amarelo vira vermelho e o expulso não marca', () => {
  let x = run(night(), 'start');
  x = run(x, 'card', {team: 1, player: 10, color: 'yellow'});
  x = run(x, 'card', {team: 1, player: 10, color: 'yellow'});
  assert.deepEqual([x.matches[0].cards[1].color, x.matches[0].cards[1].second_yellow], ['red', true]);
  assert.throws(() => run(x, 'goal', goal(1, 10)), /expulso/);
});

test('próxima partida usa a fila e devolve os times da anterior', () => {
  let x = run(night(), 'start');
  x = run(x, 'end');
  x = run(x, 'next', {teams: [3, 1]});
  assert.deepEqual([x.matches[1].teams, x.queue], [[3, 1], [2]]);
  assert.throws(() => run(x, 'next', {teams: [2, 2]}), /Encerre|diferentes/);
});

test('não altera a noite original e recusa o que exige conexão', () => {
  const original = night();
  run(original, 'start');
  assert.equal(original.matches[0].status, 'ready');
  assert.throws(() => run(original, 'create'), /exige conexão/);
});
