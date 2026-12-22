// Estado da quadra compartilhado pelos módulos. Quem muda o estado chama rerender() para a tela acompanhar.

export const state = {
  night: null,       // noite exibida: a do servidor mais os comandos pendentes
  base: null,        // última noite confirmada pelo servidor
  pending: [],       // comandos ainda não enviados (fila offline)
  players: [],
  csrf: '',          // vazio = visitante; 'offline' = admin sem conexão para confirmar
  offset: 0,         // desvio em ms entre o relógio do servidor e o do aparelho
  offline: false,
  blocked: false,    // o servidor recusou um comando; a fila espera o admin decidir
  busy: false,
  editing: false,    // um formulário está aberto; não redesenhar por baixo dele
  refreshing: null,
};

let renderer = () => {};
export const onRender = fn => { renderer = fn; };
export const rerender = () => renderer();

export const serverNow = () => (Date.now() + state.offset) / 1000;

export const team = id => state.night.teams.find(t => t.id === id);
export const teamIndex = id => state.night.teams.findIndex(t => t.id === id);
export const playerName = id => state.night.players.find(p => p.id === id)?.name || 'Jogador';
export const isKeeper = id => state.night.players.find(p => p.id === id)?.position === 'goleiro';
