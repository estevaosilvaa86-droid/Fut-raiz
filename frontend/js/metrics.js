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
 * Segundos de punição que faltam para o time (após cartão vermelho), pelo tempo de jogo.
 * Com dois vermelhos sobrepostos, vale o que termina por último.
 */
export function penaltyLeft(match, teamId, elapsed) {
  const ends = (match.cards || [])
    .filter(c => c.team === teamId && c.color === 'red')
    .map(c => c.second + RED_CARD_SECONDS - elapsed);
  return Math.max(0, Math.ceil(Math.max(0, ...ends)));
}
