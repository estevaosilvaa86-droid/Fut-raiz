// Simula no aparelho o mesmo comando que o servidor aplica (backend/app/match.py), para a tela responder
// na hora e a quadra funcionar sem internet. O servidor continua sendo quem decide. Sem DOM: testável no Node.
import {MATCH_SECONDS, punished} from '../metrics.js';

/** Devolve uma cópia da noite com o comando aplicado, ou lança erro se a regra não permitir. */
export function localApply(night, command) {
  const x = structuredClone(night), m = x.matches.at(-1), at = command.at, p = command.payload;
  const elapsed = () => Math.min(MATCH_SECONDS, m.elapsed + (m.status === 'running' ? Math.max(0, at - m.since) : 0));
  const finish = reason => { m.elapsed = elapsed(); m.since = null; m.status = 'finished'; m.reason = reason; };
  const score = () => m.teams.map(i => m.events.filter(e => e.team === i).length);
  if (m?.status === 'running' && elapsed() >= MATCH_SECONDS) finish('time');
  switch (command.action) {
    case 'start':
      if (!m || m.status !== 'ready') throw Error('Estado inválido');
      m.status = 'running';
      m.since = at;
      break;
    case 'resume':
      if (!m || m.status !== 'paused') throw Error('Estado inválido');
      m.status = 'running';
      m.since = at;
      break;
    case 'pause':
      if (!m || m.status !== 'running') throw Error('Partida não está em andamento');
      m.elapsed = elapsed();
      m.since = null;
      m.status = 'paused';
      break;
    case 'end':
      if (!m || !['running', 'paused'].includes(m.status)) throw Error('Estado inválido');
      finish('manual');
      break;
    case 'expire':
      x.expiry_pending = false;
      break;
    case 'goal':
    case 'edit':
    case 'undo': {
      if (!m) throw Error('Crie uma partida');
      if (command.action === 'goal' && m.status !== 'running') throw Error('Inicie ou retome a partida');
      if (command.action === 'goal' && [p.author, p.assist].some(id => punished(m, Math.floor(elapsed())).has(id))) {
        throw Error('Jogador expulso não participa do lance');
      }
      const previous = m.status;
      if (command.action === 'undo') m.events.splice(p.index, 1);
      else {
        const e = {
          team: p.team,
          author: p.author,
          assist: p.assist,
          own: p.own,
          second: command.action === 'goal' ? Math.floor(elapsed()) : m.events[p.index].second
        };
        if (command.action === 'goal') m.events.push(e);
        else m.events[p.index] = e;
      }
      if (Math.max(...score()) > 2) throw Error('Placar excede dois gols');
      if (Math.max(...score()) === 2) finish('goals');
      else if (previous === 'finished' && m.reason === 'goals') { m.status = 'paused'; m.reason = null; }
      break;
    }
    case 'card': {
      if (!m || !['running', 'paused'].includes(m.status)) throw Error('Inicie a partida para dar cartão');
      if (punished(m, Math.floor(elapsed())).has(p.player)) throw Error('Jogador já expulso');
      m.cards ??= [];
      const secondYellow = p.color === 'yellow' && m.cards.some(k => k.player === p.player && k.color === 'yellow');
      m.cards.push({team: p.team, player: p.player, color: secondYellow ? 'red' : p.color, second_yellow: secondYellow, second: Math.floor(elapsed())});
      break;
    }
    case 'uncard':
      if (!m?.cards?.[p.index]) throw Error('Cartão inexistente');
      m.cards.splice(p.index, 1);
      break;
    case 'next': {
      if (m && m.status !== 'finished') throw Error('Encerre a partida atual');
      const available = [...x.queue, ...(m?.teams || [])];
      const pair = p.teams;
      if (!Array.isArray(pair) || pair.length !== 2 || pair[0] === pair[1] ||
          pair.some(id => !available.includes(id))) throw Error('Escolha dois times diferentes');
      x.matches.push({teams: pair, events: [], cards: [], status: 'ready', elapsed: 0, since: null, reason: null});
      x.queue = available.filter(id => !pair.includes(id));
      break;
    }
    case 'close':
      if (m && m.status !== 'finished') throw Error('Encerre a partida primeiro');
      x.closed = true;
      break;
    default:
      throw Error('Esta ação exige conexão');
  }
  x.version++;
  return x;
}
