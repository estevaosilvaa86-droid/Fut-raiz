# Como o Fut Raiz funciona

Este guia explica o sistema em português simples, para quem não programa.

---

## 1. Visão geral

O Fut Raiz tem duas partes que trabalham juntas:

- **Frontend**: as telas que você vê no celular ou no computador: início, quadra ao vivo, histórico, ranking, jogadores e perfil. São páginas HTML com JavaScript, sem framework, guardadas na pasta `frontend/`.
- **Backend**: o "cérebro" que fica no servidor. Ele confere as regras (por exemplo: 2 gols encerram a partida), guarda tudo no banco de dados e devolve as informações para as telas. Fica na pasta `backend/` e é escrito em Python com FastAPI.

**Como os dois conversam:** a tela faz pedidos ao backend pelo endereço `/api/...`, por exemplo `GET /api/nights` ("me dá o histórico") ou `POST /api/live` ("registra este gol"). O backend responde com os dados em formato JSON e a tela se redesenha. O próprio backend também entrega os arquivos das telas, então tudo roda num único endereço.

Qualquer pessoa pode **ver** placar, histórico, ranking e perfis. Só o **administrador**, depois de entrar com usuário e senha, pode **mudar** algo: cadastrar jogadores, comandar a partida e corrigir o histórico.

---

## 2. Estrutura de pastas

```
Fut-raiz/
├── backend/            o servidor (Python)
│   ├── app/            o código do servidor
│   │   └── routes/     os endereços da API, um arquivo por assunto
│   └── migrations/     histórico de mudanças na estrutura do banco
├── frontend/           as telas (HTML, CSS, JavaScript)
│   ├── js/             a lógica de cada tela
│   ├── css/            cores, fontes e o visual
│   └── assets/         ícones, logos e emblemas de nível
├── tests/              testes automáticos
├── scripts/            backup do banco (PowerShell)
├── docs/               esta documentação e imagens
├── Dockerfile          receita para empacotar o sistema
└── docker-compose.yml  sobe banco + sistema no seu computador
```

### Backend (`backend/app/`)

| Arquivo | Papel |
|---|---|
| `main.py` | Liga tudo: inicia o banco, define as proteções de segurança, trata erros e registra as rotas. |
| `match.py` | **As regras do jogo.** Criar noite, montar times, iniciar e pausar, gols, cartões, punição, fim por tempo ou por 2 gols. Não sabe nada de banco nem de internet: só recebe a noite e a altera. |
| `stats.py` | Calcula XP, níveis e estatísticas do ranking a partir dos lances. |
| `profiles.py` | Monta o perfil de um jogador (números, posição no ranking, histórico partida a partida). |
| `models.py` | Descreve as tabelas do banco. |
| `database.py` | Conexão com o banco e travas para dois comandos não se atropelarem. |
| `migrate.py` | Atualiza a estrutura do banco sozinho quando o sistema inicia. |
| `schemas.py` | Diz o formato aceito em cada pedido; recusa campos estranhos. |
| `security.py` | Senha do admin, sessão de login, proteção contra ataques (CSRF) e bloqueio de quem erra a senha muitas vezes. |
| `audit.py`, `logs.py` | Registram quem fez cada ação e os eventos do servidor. |
| `routes/auth.py` | Login, logout e "estou logado?". |
| `routes/players.py` | Listar, cadastrar e editar jogadores. |
| `routes/live.py` | A partida ao vivo: leitura pública e comandos do admin. |
| `routes/public.py` | Histórico de noites, ranking e perfil. |
| `routes/admin.py` | Corrigir histórico, zerar temporada e baixar backup. |

### Frontend (`frontend/`)

| Tela | Arquivo HTML | Lógica |
|---|---|---|
| Início | `index.html` | `js/dashboard.js` |
| Quadra ao vivo | `live.html` | `js/live.js` e a pasta `js/live/` |
| Histórico | `history.html` | `js/history.js` |
| Corrigir histórico (admin) | `history-admin.html` | `js/history-admin.js` |
| Jogadores | `players.html` | `js/players.js` |
| Perfil | `profile.html` | `js/profile.js` |
| Ranking | `rankings.html` | `js/rankings.js` |
| Login | `login.html` | `js/login.js` |
| Votação do melhor da noite | `vote.html` | `js/vote.js` |

A quadra ao vivo é a tela mais complexa, então fica dividida em partes dentro de `js/live/`:

| Arquivo | O que faz |
|---|---|
| `state.js` | Guarda o estado da tela: a noite, a fila de comandos ainda não enviados e se o admin está logado. |
| `engine.js` | Repete no celular as regras do servidor, para a tela responder na hora e funcionar sem internet. |
| `sync.js` | Envia os comandos ao servidor em ordem e guarda tudo no aparelho enquanto não há internet. |
| `setup.js` | Presença, montagem dos times e escolha da próxima partida. |
| `board.js` | Placar, cronômetro, botões do admin, lances e resumo da noite. |
| `dialogs.js` | Janelas de registrar gol e dar cartão. |
| `effects.js` | Comemoração do gol, apito, tela sempre acesa e tela cheia. |
| `dom.js` | Peças pequenas para montar a tela (botões e campos). |

Arquivos usados por todas as telas:

- `js/ui.js`: peças comuns (menu, botões, avisos, chamadas à API, botão de compartilhar no WhatsApp).
- `js/metrics.js`: contas que as telas mostram (nível, cronômetro, punição do cartão vermelho, resumo da noite para compartilhar). Fica separado para poder ser testado.
- `js/share-card.js`: desenha o card de imagem da noite para compartilhar no WhatsApp.
- `js/theme.js`: aplica o tema claro ou escuro antes de a tela aparecer.
- `sw.js`: o *service worker*, que guarda uma cópia da quadra no aparelho para ela abrir mesmo sem internet.
- `manifest.webmanifest`: permite instalar o Fut Raiz como aplicativo no celular.

---

## 3. Os fluxos principais, passo a passo

### 3.1 Criar a noite e a partida
1. O admin abre **Quadra ao vivo** e marca quem está presente.
2. A tela envia o comando `create`. O backend confere se há goleiros e jogadores de linha suficientes e abre uma **noite** nova (só se a anterior estiver encerrada).
3. O admin monta os times na mão ou pede o sorteio (comando `teams`). Cada time tem 1 goleiro e 5 de linha; todos vão para a **fila**. As cores são fixas, iguais aos coletes: Time 1 vermelho, Time 2 azul, Time 3 verde e Time 4 preto (definidas em `css/tokens.css`).
4. O admin escolhe os dois times da partida (comando `next`). A partida nasce "pronta", com o cronômetro parado.

### 3.2 Partida ao vivo
1. **Iniciar** (`start`) liga o cronômetro de 7 minutos. **Pausar** (`pause`) e **Retomar** (`resume`) param e voltam a contar.
2. O cronômetro é calculado pelo horário em que a partida começou e pelo horário do servidor; por isso todos os celulares mostram o mesmo tempo.
3. Cada ação do admin é aplicada **primeiro no próprio celular** (a tela responde na hora) e guardada no aparelho. Depois é enviada ao servidor. Sem internet, os comandos ficam numa fila e são enviados quando a conexão voltar.
4. O servidor confere tudo de novo. Se recusar algo (por exemplo, outro admin mudou a partida antes), a tela avisa e preserva os registros para o admin exportar ou descartar.

### 3.3 Gol
1. O admin toca em **Gol**, escolhe o time beneficiado, o tipo (normal ou contra), o autor e, se houver, a assistência.
2. O backend confere se o autor é do time certo e se não está cumprindo punição de cartão vermelho.
3. O gol é gravado com o segundo em que aconteceu.
4. **Quem fizer 2 gols vence na hora**: a partida termina sozinha. Desfazer ou corrigir um gol pode reabrir a partida (pausada) se o placar cair abaixo de 2.

### 3.4 Cartão e punição
1. O admin toca em **Cartão**, escolhe a cor (amarelo ou vermelho), o time e o jogador.
2. O **segundo amarelo** do mesmo jogador na partida vira vermelho automaticamente.
3. O **vermelho** começa uma punição de **2 minutos de jogo** (o tempo só corre com a partida rolando). Durante a punição, o jogador não pode marcar nem dar assistência, e o placar mostra "Punição 01:45", por exemplo.
4. A punição acaba de dois jeitos:
   - **passaram os 2 minutos**: o jogador volta;
   - **o time dele sofreu um gol antes disso**: a punição acaba na hora, sem ninguém clicar em nada, e o jogador volta.
5. Se houver **mais de um jogador punido no mesmo time**, cada gol sofrido libera **só um**: o que tem menos tempo restante.
6. O **cartão nunca some**: continua na linha do tempo da partida, no histórico e nas estatísticas do jogador. Só a punição de tempo acaba.
7. O fim da punição não fica gravado: ele é calculado a partir dos cartões e dos gols (`red_card_ends` em `match.py` e `redCardEnds` em `metrics.js`, com a mesma regra). Por isso, se um gol for desfeito, a punição volta a valer sozinha.
8. Um cartão dado por engano pode ser removido (`uncard`); a remoção fica registrada na auditoria.

### 3.5 Fim da partida e da noite
1. A partida termina por **2 gols**, pelo **fim dos 7 minutos** ou pelo botão **Encerrar**.
2. No fim por tempo, as telas já mostram a partida encerrada (marcada como "provisória") até o admin confirmar.
3. O admin escolhe os dois times da próxima partida entre a fila e os que acabaram de jogar (quem não for escolhido fica na fila) ou **encerra a noite** (`close`).

### 3.6 Histórico e compartilhamento
1. A tela **Histórico** pede as noites ao servidor (`GET /api/nights`), da mais nova para a mais antiga, 10 por vez ("Carregar noites anteriores").
2. Cada noite mostra as partidas, os placares, os autores dos gols e os cartões.
3. Toda noite com pelo menos uma partida encerrada tem o botão **Compartilhar**. Ele gera um **card de imagem** com os resultados e os destaques (melhor da noite, artilharia, assistências, maior XP e melhor goleiro), junto com o mesmo resumo em texto. No celular abre o menu de compartilhar (é só escolher o WhatsApp); no computador baixa a imagem e abre o WhatsApp com o texto.
4. O botão funciona para qualquer noite, inclusive as antigas e depois de fechar e abrir o sistema, porque o resumo é montado a partir dos dados salvos no servidor.
5. A quadra ao vivo também tem o botão **Compartilhar no WhatsApp** no resumo da noite. As duas telas usam a mesma função (`nightSummary` em `metrics.js`), então o texto é sempre igual.
6. O admin pode **corrigir** uma noite encerrada (editar ou apagar gol, apagar partida) em `history-admin.html`. Ranking e perfis se ajustam sozinhos, porque o XP é sempre recalculado a partir dos lances.

### 3.7 Melhor da noite
1. Quando o admin encerra a noite, abre uma votação de **2 horas**. Na quadra e no histórico aparecem os botões **Votar no melhor da noite** e **Enviar link da votação** (manda o link pelo WhatsApp).
2. Qualquer pessoa com o link vota em `vote.html`, sem login. Só concorre quem jogou naquela noite. Vale **um voto por celular**: o servidor grava um cookie no aparelho e guarda só o hash dele (tabela `mvp_votes`).
3. Enquanto a votação está aberta, ninguém vê a contagem, só que o voto foi registrado.
4. O admin pode encerrar antes em `history-admin.html` (**Encerrar votação**).
5. Ganha o mais votado. Empate nos votos desempata pelo XP da noite; se ainda empatar, todos levam. O vencedor ganha **50 XP** e aparece no histórico, no card de imagem e no perfil ("Melhor da noite").
6. Limite: quem apaga os cookies ou usa outro navegador consegue votar de novo. Noites encerradas antes desta funcionalidade não têm votação.

### 3.8 Conquistas
1. São medalhas no perfil do jogador; **não dão XP**. Como o resto, são calculadas a partir dos lances (`ACHIEVEMENTS` em `profiles.py`), então uma correção no histórico também corrige as medalhas.
2. Na partida: **Doblete** (2 gols numa partida) e **Garçom** (2 assistências numa partida).
3. Na carreira: Artilheiro (10 gols), Matador (50), Lenda do gol (100), Maestro (25 assistências), Raiz (50 partidas), Vencedor (25 vitórias), Paredão (10 jogos sem sofrer gol, só para goleiros), Craque da noite (1 vez melhor da noite) e Ídolo da galera (5 vezes).
4. O perfil mostra as conquistadas em destaque e as que faltam com o progresso (ex.: 4/10). O resumo da noite e o card de imagem citam quem fez **Doblete** naquela noite.

### 3.9 Ranking, XP e níveis
- Gol vale 30 XP, assistência 20, vitória 10 e melhor da noite 50. Cartão não mexe no XP.
- Níveis: Bronze (0), Prata (300), Ouro (800), Diamante (1500) e Lenda (3000).
- O XP **não é salvo**: é recalculado a cada consulta a partir de todas as partidas encerradas.

---

## 4. Onde os dados ficam salvos

**No servidor (banco PostgreSQL):**

| Tabela | O que guarda |
|---|---|
| `players` | Jogadores: nome, apelido, posição, foto e se está ativo. |
| `futsal_nights` | Cada noite inteira num único documento: presentes, times, fila e todas as partidas, com gols, cartões, cronômetro e situação. |
| `users` | O administrador (a senha fica embaralhada, nunca em texto). |
| `auth_sessions` | Sessões de login abertas. |
| `login_attempts` | Senhas erradas, para bloquear quem tenta adivinhar. |
| `mvp_votes` | Votos do melhor da noite: noite, jogador e o hash do cookie do celular que votou. |
| `audit_log` | Quem fez o quê e quando, incluindo uma cópia completa antes de zerar a temporada. |

Em produção, o banco fica na Neon e o sistema roda no Render. No seu computador, o banco roda no Docker.

**No celular ou computador (navegador):**
- A cópia da partida e os comandos ainda não enviados (para funcionar offline).
- O tema escolhido e qual jogador é "você".
- A cópia das telas da quadra, feita pelo `sw.js`.

---

## 5. Como rodar o sistema

### No seu computador (com Docker)
1. Instale o **Docker Desktop**.
2. Copie o arquivo `.env.example` para `.env` e troque as senhas. A senha do admin precisa de pelo menos 12 caracteres.
3. No terminal, dentro da pasta do projeto, rode:
   ```
   docker compose up -d --build
   ```
4. Abra http://localhost:8000 e entre com o usuário e a senha do `.env`.

### Rodar os testes
```
pip install -r backend/requirements-dev.txt
python -m pytest          # regras do servidor
node --test 'tests/frontend/*.test.mjs'   # contas das telas
```

### Backup
- Pelo navegador (admin): abra `/api/admin/export` para baixar um JSON com tudo.
- Completo: `.\scripts\backup-producao.ps1` (produção) ou `.\scripts\backup.ps1` (local).

Mais detalhes técnicos (API, variáveis de ambiente, migrations) estão no `README.md`.
