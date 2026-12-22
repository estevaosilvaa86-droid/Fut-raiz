// Regras de exibição de XP, nível, ranking e cronômetro. Sem DOM: testável no Node.
// Limites iguais aos de backend/app/stats.py.
export const LEVELS = [
  {name: 'Bronze', key: 'bronze', min: 0},
  {name: 'Prata', key: 'prata', min: 300},
  {name: 'Ouro', key: 'ouro', min: 800},
  {name: 'Diamante', key: 'diamante', min: 1500},
  {name: 'Lenda', key: 'lenda', min: 3000}
];

export const MATCH_SECONDS = 420;

/** Nível atual, próximo nível, percentual da barra e XP que falta. Use o XP geral. */
export function levelProgress(xp) {
  const value = Number.isFinite(xp) && xp > 0 ? xp : 0;
  const index = LEVELS.findLastIndex(level => value >= level.min);
  const current = LEVELS[index], next = LEVELS[index + 1];
  if (!next) return {current, next: null, pct: 100, remaining: 0};
  return {current, next, pct: Math.round((value - current.min) / (next.min - current.min) * 100), remaining: next.min - value};
}

/** Jogadores com partidas, do maior XP para o menor; empate decidido pelo apelido. */
export function rankByXp(players) {
  return players.filter(p => p.games > 0).sort(compareXp);
}

/** Ordem do ranking: mais XP primeiro; empate decidido pelo apelido. */
export function compareXp(a, b) {
  return b.xp - a.xp || a.nickname.localeCompare(b.nickname, 'pt-BR');
}

/** Segundos já jogados. serverNow: hora do servidor em segundos (já corrigida pelo desvio). */
export function elapsedSeconds(match, serverNow) {
  const running = match.status === 'running' && match.since != null;
  return match.elapsed + (running ? Math.max(0, serverNow - match.since) : 0);
}

/** Segundos restantes da partida, arredondados para cima e nunca negativos. */
export function secondsLeft(match, serverNow, duration = MATCH_SECONDS) {
  return Math.max(0, Math.ceil(duration - elapsedSeconds(match, serverNow)));
}

export const RED_CARD_SECONDS = 120;

/**
 * Segundo de jogo em que acaba a punição de cada vermelho (Map índice do cartão → fim).
 * Mesma regra do servidor (match.py, red_card_ends): cada gol sofrido encerra na hora
 * a punição de quem, no time, tem menos tempo restante. O cartão continua registrado.
 */
export function redCardEnds(match) {
  const cards = match.cards || [];
  const ends = new Map();
  cards.forEach((c, i) => { if (c.color === 'red') ends.set(i, c.second + RED_CARD_SECONDS); });
  for (const e of [...(match.events || [])].sort((a, b) => a.second - b.second)) {
    const active = [...ends].filter(([i, end]) => cards[i].team !== e.team && cards[i].second <= e.second && e.second < end);
    if (active.length) ends.set(active.reduce((a, b) => (b[1] < a[1] ? b : a))[0], e.second);
  }
  return ends;
}

/** Jogadores cumprindo punição de vermelho neste segundo de jogo. */
export function punished(match, second) {
  return new Set([...redCardEnds(match)].filter(([, end]) => second < end).map(([i]) => match.cards[i].player));
}

/** Segundos de punição que faltam para o time; com dois vermelhos ativos, vale o que termina por último. */
export function penaltyLeft(match, teamId, elapsed) {
  const left = [...redCardEnds(match)]
    .filter(([i]) => match.cards[i].team === teamId)
    .map(([, end]) => end - elapsed);
  return Math.max(0, Math.ceil(Math.max(0, ...left)));
}

/**
 * Resumo de uma noite (partidas encerradas): placares, destaques e o texto do WhatsApp.
 * Usado pela quadra ao vivo e pelo histórico, para que o texto compartilhado seja sempre o mesmo.
 */
export function nightSummary(night) {
  const team = id => night.teams.find(t => t.id === id);
  const games = night.matches.filter(m => m.status === 'finished');
  const rows = new Map(night.players.map(p => [p.id, {...p, g: 0, a: 0, xp: 0, games: 0, ga: 0, clean: 0}]));
  const lines = ['*FUT-RAIZ | RESUMO DA NOITE*', new Date(night.date).toLocaleDateString('pt-BR', {timeZone: 'America/Manaus'}), '', '*Resultados*'];
  const results = [];
  for (const m of games) {
    const [a, b] = m.teams, sa = m.events.filter(e => e.team === a).length, sb = m.events.filter(e => e.team === b).length;
    lines.push(`${team(a).name} ${sa} × ${sb} ${team(b).name}`);
    results.push({a, b, sa, sb});
    for (const [id, gf, ga] of [[a, sa, sb], [b, sb, sa]]) {
      for (const pid of team(id).players) {
        const r = rows.get(pid);
        r.games++;
        r.ga += ga;
        r.clean += Number(ga === 0);
        r.xp += gf > ga ? 10 : 0;
      }
    }
    for (const e of m.events) {
      if (!e.own) {
        const r = rows.get(e.author);
        r.g++;
        r.xp += 30;
        if (e.assist !== null) {
          const s = rows.get(e.assist);
          s.a++;
          s.xp += 20;
        }
      }
    }
  }
  lines.push('', '*Destaques*');
  const highlights = [];
  if (night.mvp?.winners.length) highlights.push('Melhor da noite: ' + night.mvp.winners.map(id => rows.get(id)?.name || 'Jogador').join(', '));
  for (const [label, k] of [['Artilharia', 'g'], ['Assistências', 'a'], ['Maior XP', 'xp']]) {
    const max = Math.max(0, ...[...rows.values()].map(r => r[k]));
    if (max) highlights.push(label + ': ' + [...rows.values()].filter(r => r[k] === max).map(r => r.name).join(', ') + ' — ' + max);
  }
  const keep = [...rows.values()].filter(r => r.position === 'goleiro' && r.games >= 2).sort((a, b) => a.ga / a.games - b.ga / b.games || b.clean - a.clean);
  if (keep.length) {
    const k = keep[0];
    highlights.push('Melhor goleiro: ' + keep.filter(r => r.ga / r.games === k.ga / k.games && r.clean === k.clean).map(r => r.name).join(', ') + ' — ' + (k.ga / k.games).toFixed(2) + ' gols/jogo');
  } else highlights.push('Melhor goleiro: mínimo de 2 jogos');
  // Conquista Doblete: 2 gols do mesmo jogador numa partida
  const doblete = new Set(games.flatMap(m => m.events.filter(e => !e.own).map(e => e.author)
    .filter((id, i, all) => all.indexOf(id) !== i)));
  if (doblete.size) highlights.push('Doblete: ' + [...doblete].map(id => rows.get(id).name).join(', '));
  lines.push(...highlights);
  return {results, highlights, text: lines.join('\n')};
}
