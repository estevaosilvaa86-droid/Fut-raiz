// Card de imagem do resumo da noite (PNG 1080×1350, formato retrato do WhatsApp).
// Desenhado no canvas do navegador, sem biblioteca; o texto vem de metrics.nightSummary.
import {nightSummary} from './metrics.js';
import {shareOnWhatsApp} from './ui.js';

const W = 1080, H = 1350, PAD = 72;
const RESULTS_TOP = 400, RESULTS_BOTTOM_MAX = 920, BOX_H = 120;
const MAX_ROWS = 24;   // shortcut: acima disso mostra "+N partidas"; noites tão longas são raras
// Fundo sempre escuro (identidade do Fut Raiz), mesmo com o app no tema claro. Valores de tokens.css.
const C = {bg: '#0d0b12', glow: '#2a1f48', surface: '#1c1925', border: '#2f2a3a', text: '#f3f0f8',
  muted: '#aba5b8', faint: '#847d93', accent: '#bca5ff', win: '#34d17f', gold: '#f5c443'};
const DISPLAY = '"Bahnschrift", "DIN Alternate", "Barlow Condensed", "Roboto Condensed", sans-serif-condensed, "Arial Narrow", sans-serif';
const BODY = 'system-ui, -apple-system, "Segoe UI", Roboto, Arial, sans-serif';

/** Cor de cada time lida dos tokens do CSS, para o card seguir as cores fixas dos coletes. */
function teamColors() {
  const css = getComputedStyle(document.documentElement);
  return [1, 2, 3, 4, 5, 6].map(n => css.getPropertyValue(`--team-${n}`).trim() || C.accent);
}

/** Quantas colunas e que altura de linha cabem para `count` partidas na área de resultados. */
export function cardLayout(count, highlights) {
  const bottom = Math.min(RESULTS_BOTTOM_MAX, H - 170 - Math.ceil(highlights / 2) * BOX_H);
  const shown = Math.min(count, MAX_ROWS);
  const columns = shown > 8 ? 2 : 1;
  const rows = Math.ceil(shown / columns) || 1;
  const rowH = Math.min(96, Math.floor((bottom - RESULTS_TOP) / rows));
  return {columns, rowH, shown, hidden: count - shown, bottom};
}

/** Corta o texto com reticências para caber na largura. */
function fit(ctx, text, width) {
  if (ctx.measureText(text).width <= width) return text;
  while (text.length > 1 && ctx.measureText(text + '…').width > width) text = text.slice(0, -1);
  return text + '…';
}

function roundRect(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.roundRect ? ctx.roundRect(x, y, w, h, r) : ctx.rect(x, y, w, h);
}

async function loadLogo() {
  const img = new Image();
  img.src = '/assets/fr-512.png';
  try { await img.decode(); return img; } catch { return null; }   // sem logo o card sai igual
}

function drawHeader(ctx, night, logo) {
  const glow = ctx.createRadialGradient(W * .8, 0, 0, W * .8, 0, W);
  glow.addColorStop(0, C.glow);
  glow.addColorStop(1, C.bg);
  ctx.fillStyle = glow;
  ctx.fillRect(0, 0, W, H);
  let x = PAD;
  if (logo) { ctx.drawImage(logo, PAD, 76, 132, 132); x += 160; }
  ctx.fillStyle = C.text;
  ctx.font = `800 84px ${DISPLAY}`;
  ctx.fillText('FUT RAIZ', x, 160);
  ctx.fillStyle = C.accent;
  ctx.font = `700 30px ${BODY}`;
  ctx.fillText('RESUMO DA NOITE', x, 204);
  const date = new Date(night.date).toLocaleDateString('pt-BR', {timeZone: 'America/Manaus', weekday: 'long', day: '2-digit', month: 'long'});
  ctx.fillStyle = C.muted;
  ctx.font = `500 34px ${BODY}`;
  ctx.fillText(date.charAt(0).toUpperCase() + date.slice(1), PAD, 300);
  ctx.fillStyle = C.faint;
  ctx.font = `700 26px ${BODY}`;
  ctx.fillText('RESULTADOS', PAD, RESULTS_TOP - 24);
}

function drawChip(ctx, x, y, size, color) {
  roundRect(ctx, x, y, size, size, size / 4);
  ctx.fillStyle = color;
  ctx.fill();
  ctx.strokeStyle = 'rgba(255,255,255,.35)';   // contorno para o time preto aparecer no fundo escuro
  ctx.lineWidth = 2;
  ctx.stroke();
}

function drawResults(ctx, night, results, layout) {
  const colors = teamColors();
  const team = id => night.teams.find(t => t.id === id);
  const index = id => night.teams.findIndex(t => t.id === id);
  const gap = 24, colW = (W - PAD * 2 - gap * (layout.columns - 1)) / layout.columns;
  const rowH = layout.rowH, size = Math.max(22, rowH * .5), chip = Math.max(14, rowH * .22);
  results.slice(0, layout.shown).forEach(({a, b, sa, sb}, i) => {
    const perCol = Math.ceil(layout.shown / layout.columns);
    const x = PAD + Math.floor(i / perCol) * (colW + gap), y = RESULTS_TOP + (i % perCol) * rowH;
    roundRect(ctx, x, y + 4, colW, rowH - 8, 16);
    ctx.fillStyle = C.surface;
    ctx.fill();
    const mid = y + rowH / 2, nameW = colW / 2 - size * 1.6 - chip - 36;
    ctx.textBaseline = 'middle';
    ctx.font = `800 ${size}px ${DISPLAY}`;
    ctx.textAlign = 'center';
    ctx.fillStyle = C.text;
    ctx.fillText(`${sa} × ${sb}`, x + colW / 2, mid);
    ctx.font = `600 ${size * .78}px ${BODY}`;
    for (const [id, own, other, left] of [[a, sa, sb, true], [b, sb, sa, false]]) {
      const name = fit(ctx, team(id).name, nameW);
      if (left) {
        drawChip(ctx, x + 22, mid - chip / 2, chip, colors[index(id) % 6]);
        ctx.fillStyle = own > other ? C.text : C.muted;
        ctx.textAlign = 'left';
        ctx.fillText(name, x + 34 + chip, mid);
      } else {
        drawChip(ctx, x + colW - 22 - chip, mid - chip / 2, chip, colors[index(id) % 6]);
        ctx.fillStyle = own > other ? C.text : C.muted;
        ctx.textAlign = 'right';
        ctx.fillText(name, x + colW - 34 - chip, mid);
      }
    }
    ctx.textAlign = 'left';
    ctx.textBaseline = 'alphabetic';
  });
  if (layout.hidden) {
    ctx.fillStyle = C.faint;
    ctx.font = `500 26px ${BODY}`;
    ctx.fillText(`+${layout.hidden} partidas`, PAD, layout.bottom + 30);
  }
}

function drawHighlights(ctx, highlights, top) {
  ctx.fillStyle = C.faint;
  ctx.font = `700 26px ${BODY}`;
  ctx.fillText('DESTAQUES', PAD, top);
  const gap = 24, colW = (W - PAD * 2 - gap) / 2;
  highlights.forEach((line, i) => {   // grade 2×2: cabe mais partida acima sem apertar o rodapé
    const x = PAD + (i % 2) * (colW + gap), y = top + 24 + Math.floor(i / 2) * BOX_H;
    const [label, value = ''] = line.split(/: (.*)/s);
    roundRect(ctx, x, y, colW, BOX_H - 16, 16);
    ctx.fillStyle = C.surface;
    ctx.fill();
    ctx.fillStyle = i === 0 ? C.gold : C.accent;
    ctx.font = `700 22px ${BODY}`;
    ctx.fillText(label.toUpperCase(), x + 24, y + 38);
    ctx.fillStyle = C.text;
    ctx.font = `700 32px ${BODY}`;
    ctx.fillText(fit(ctx, value, colW - 48), x + 24, y + 82);
  });
}

function drawFooter(ctx) {
  ctx.fillStyle = C.faint;
  ctx.font = `500 26px ${BODY}`;
  ctx.textAlign = 'center';
  ctx.fillText(location.host, W / 2, H - 56);
  ctx.textAlign = 'left';
}

/** Desenha o card da noite e devolve o canvas. */
export async function drawNightCard(night) {
  const {results, highlights} = nightSummary(night);
  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext('2d');
  drawHeader(ctx, night, await loadLogo());
  const layout = cardLayout(results.length, highlights.length);
  drawResults(ctx, night, results, layout);
  drawHighlights(ctx, highlights, layout.bottom + (layout.hidden ? 80 : 50));
  drawFooter(ctx);
  return canvas;
}

function download(blob, name) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

/**
 * Compartilha a noite: no celular abre o menu de compartilhar com a imagem e o texto
 * (é só escolher o WhatsApp); no computador baixa a imagem e abre o WhatsApp com o texto.
 */
export async function shareNight(night) {
  const {text} = nightSummary(night);
  const blob = await new Promise(resolve => drawNightCard(night).then(c => c.toBlob(resolve, 'image/png')));
  const file = new File([blob], `fut-raiz-${night.date.slice(0, 10)}.png`, {type: 'image/png'});
  if (navigator.canShare?.({files: [file]})) {
    try {
      await navigator.share({files: [file], text});
      return;
    } catch (e) {
      if (e.name === 'AbortError') return;   // a pessoa fechou o menu
    }
  }
  download(blob, file.name);
  shareOnWhatsApp(text);
}
