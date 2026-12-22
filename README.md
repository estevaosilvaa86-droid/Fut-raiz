# Fut Raiz ⚽

Sistema para organizar o futsal amador da semana: lista de jogadores, partida ao vivo com cronômetro, ranking por XP, perfil de cada atleta e histórico das noites.

**Demonstração:** https://fut-raiz.onrender.com (plano gratuito do Render: o primeiro acesso pode levar uns 30 segundos para acordar)

![Partida ao vivo](docs/img/fut-ao-vivo.png)

| Ranking | Perfil no celular |
|---|---|
| ![Ranking](docs/img/fut-ranking.png) | <img src="docs/img/fut-perfil-celular.png" width="260" alt="Perfil no celular"> |

## O que o sistema faz
- **Partida ao vivo:** tempo único de 7 minutos, gols com assistência, cartão amarelo e vermelho (o vermelho dá 2 minutos de punição) e fila de times na espera.
- **Ranking por XP:** gol vale 30 XP, assistência 20, vitória 10 e melhor da noite 50; níveis Bronze, Prata, Ouro, Diamante e Lenda. Também tem artilharia, assistências e goleiros.
- **Conquistas:** medalhas no perfil (Doblete, Garçom, 10/50/100 gols, Paredão, Craque da noite e outras), sem mexer no XP.
- **Perfil do jogador:** estatísticas, aproveitamento e progresso até o próximo nível.
- **Histórico:** todas as noites com placar, lances e correção pelo administrador.
- **Visitante x administrador:** qualquer pessoa vê o ranking e o jogo ao vivo; só o admin registra lances.
- **PWA:** funciona no celular como aplicativo.

## Tecnologias
- **Back-end:** Python, FastAPI, SQLAlchemy 2 e Alembic sobre PostgreSQL ([backend/app](backend/app)).
- **Front-end:** HTML, CSS e JavaScript sem framework e sem build ([frontend](frontend)).
- **Testes:** pytest (71 testes, incluindo concorrência no PostgreSQL) e node:test.
- **Produção:** Docker no Render, publicado a cada push na `main`; banco PostgreSQL na Neon.
- **Segurança:** senhas com Argon2, sessão com expiração por inatividade, proteção CSRF, bloqueio progressivo de login, cabeçalhos de segurança e log de auditoria.

## Organização do back-end
| Arquivo | Responsabilidade |
|---|---|
| `main.py` | Monta o app: middlewares, cabeçalhos de segurança, erros e rotas |
| `database.py`, `models.py`, `migrate.py` | Conexão, tabelas e migrations |
| `schemas.py` | Formato aceito em cada requisição |
| `security.py`, `audit.py`, `logs.py` | Sessão, CSRF, bloqueio de login, auditoria e logs |
| `match.py` | Regras da noite e da partida (puras, sem banco nem HTTP) |
| `stats.py`, `profiles.py` | XP, níveis, ranking e perfil |
| `routes/` | Uma rota por assunto: `auth`, `players`, `public`, `live`, `admin` |

## Rodar localmente
1. Instale o Docker Desktop.
2. Copie `.env.example` para `.env` e troque as senhas. A senha do admin precisa de pelo menos 12 caracteres.
3. Rode `docker compose up -d --build` e abra http://localhost:8000.

A sessão do admin dura até 12 h e cai após 2 h sem uso. A senha do admin vem sempre do `.env`. Ao trocá-la e reiniciar, todas as sessões abertas caem.

## Variáveis de ambiente
| Variável | Para quê |
|---|---|
| `DATABASE_URL` | Endereço do Postgres (`postgresql+psycopg://...`) |
| `ADMIN_USER`, `ADMIN_PASSWORD` | Único administrador |
| `APP_ENV=production` | Desliga `/docs` e liga HSTS |
| `COOKIE_SECURE=true` | Cookie só por HTTPS (obrigatório em produção) |
| `TRUST_PROXY=true` | Usa o IP real que o proxy do Render repassa, no bloqueio de login |

## Testes
```
pip install -r backend/requirements-dev.txt
python -m pytest          # back-end (SQLite)
# no Postgres: defina TEST_DATABASE_URL=postgresql+psycopg://... antes
node --test tests/        # cálculos do front
```

## Banco e migrations
- Ao iniciar, o app aplica as migrations pendentes ([backend/migrations/versions](backend/migrations/versions)).
- Um banco criado antes delas é marcado como versão `0001` sem perder dados.
- **Nova mudança no banco:** altere o modelo, rode `alembic revision --autogenerate -m "descrição"` com `DATABASE_URL` definido, revise o arquivo gerado e rode os testes. O teste `test_modelos_e_migrations_estao_iguais` falha se modelo e migrations divergirem.

## Backup e restauração
- **Produção, pelo navegador:** entre como admin e abra `/api/admin/export`. Baixa um JSON com todos os jogadores e noites.
- **Produção, completo:** `.\scripts\backup-producao.ps1` pede o `DATABASE_URL` sem mostrar na tela e grava um `pg_dump` em `backups/`.
- **Local:** `.\scripts\backup.ps1`. Para testar a restauração: `.\scripts\testar-backup.ps1`.
- **Restaurar um dump:** `pg_restore --clean --no-owner -d "<endereço>" arquivo.dump`.
- **Zerar temporada:** guarda antes uma cópia completa na tabela `audit_log` (ação `temporada.zerar`).

## API
Toda escrita exige sessão de admin e o cabeçalho `X-CSRF-Token`. Os erros vêm como `{"detail": "mensagem", "fields": [...]}`.

| Método e rota | Acesso | O que faz |
|---|---|---|
| `POST /api/login`, `POST /api/logout`, `GET /api/me` | público / admin | Sessão por cookie httpOnly |
| `GET /api/players` | público | Lista; visitante vê só o apelido |
| `POST /api/players`, `PUT /api/players/{id}` | admin | Cadastro e edição |
| `GET /api/players/{id}/profile` | público | Perfil, XP e histórico do jogador |
| `GET /api/live` | público | Noite atual com o horário do servidor |
| `POST /api/live` | admin | Comandos da noite: `create`, `teams`, `next`, `start`, `pause`, `resume`, `end`, `goal`, `edit`, `undo`, `card`, `uncard`, `close`, `expire` |
| `GET /api/nights` | público | Histórico de noites |
| `GET /api/rankings?period=night\|month\|year\|all` | público | Ranking por XP |
| `GET /api/nights/{id}/vote`, `POST /api/nights/{id}/vote` | público | Votação do melhor da noite (um voto por celular) |
| `POST /api/admin/vote/{night_id}/close` | admin | Encerra a votação antes das 2 h |
| `POST /api/admin/history/{night_id}` | admin | Corrige gol ou partida de noite encerrada |
| `POST /api/admin/reset` | admin | Zera a temporada (exige `ZERAR`) |
| `GET /api/admin/export` | admin | Backup em JSON |
| `GET /api/health` | público | Healthcheck |

**Regras da partida:**
- Tempo único de 7 minutos; quem fizer 2 gols vence na hora.
- Gol vale 30 XP, assistência 20, vitória 10 e melhor da noite 50 (votação por link, 2 h depois de encerrar a noite, um voto por celular).
- Níveis: Bronze (0), Prata (300), Ouro (800), Diamante (1500) e Lenda (3000).
- Cartões: amarelo ou vermelho (`card` com `team`, `player`, `color`). O segundo amarelo do jogador na partida vira vermelho. O vermelho tira o jogador por 2 minutos de jogo; se o time dele sofrer gol antes, a punição acaba na hora e ele volta (com mais de um punido no time, cada gol libera quem tem menos tempo restante). O cartão continua no histórico. Cartão não mexe no XP.
- Desfazer ou corrigir um gol da partida atual que tinha terminado por 2 gols reabre a partida como pausada, se o placar cair abaixo de 2. Partida encerrada por tempo ou manualmente continua encerrada. Depois de criar a próxima partida, a anterior só muda pela correção do histórico, com a noite fechada.
- Fim por tempo: a leitura mostra a partida encerrada aos 7 minutos com `provisional: true` (histórico, ranking e perfil incluídos) até o admin confirmar. Comandos da fila offline com horário anterior ainda entram.
- Todo comando ao vivo leva `version`, `command_id` (UUID) e `at`. Um comando repetido não é aplicado duas vezes.

---
Projeto de [Estevão Silva](https://github.com/estevaosilvaa86-droid), estudante de Análise e Desenvolvimento de Sistemas.
