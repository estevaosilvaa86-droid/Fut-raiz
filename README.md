# Fut Raiz

[![CI](https://github.com/estevaosilvaa86-droid/Fut-raiz/actions/workflows/ci.yml/badge.svg)](https://github.com/estevaosilvaa86-droid/Fut-raiz/actions/workflows/ci.yml)
[![Licença: MIT](https://img.shields.io/badge/licen%C3%A7a-MIT-blue.svg)](LICENSE)
![Python 3.12](https://img.shields.io/badge/python-3.12-3776ab.svg)

Gestão do futsal amador da semana: partida ao vivo com cronômetro, ranking por XP, perfil de cada jogador, votação do melhor da noite e histórico das noites. Em uso toda semana por um grupo real.

**Demonstração:** https://fut-raiz.onrender.com (plano gratuito do Render; o primeiro acesso leva uns 30 s para acordar o servidor)

![Partida ao vivo](docs/img/fut-ao-vivo.png)

| Ranking | Perfil no celular |
|---|---|
| ![Ranking](docs/img/fut-ranking.png) | <img src="docs/img/fut-perfil-celular.png" width="260" alt="Perfil no celular"> |

## Funcionalidades

- Partida ao vivo com tempo único de 7 minutos, gols com assistência, cartões (o vermelho dá 2 minutos de punição) e fila de times.
- Ranking por XP com níveis de Bronze a Lenda, mais artilharia, assistências e goleiros por noite, mês, ano ou carreira.
- Votação do melhor da noite por link aberto, sem login, valendo 50 XP.
- Conquistas no perfil: Doblete, Garçom, marcas de gols e partidas, Paredão e outras.
- Card de imagem do resumo da noite para compartilhar no WhatsApp, gerado no navegador.
- PWA: a quadra ao vivo continua funcionando sem internet e sincroniza depois.

## Decisões técnicas

- **Regras isoladas.** `match.py` contém as regras da noite e da partida como funções puras sobre um dicionário; não conhece banco nem HTTP. As rotas só validam, aplicam e gravam.
- **Estatística derivada, nunca armazenada.** XP, níveis, ranking, perfil e conquistas são recalculados dos lances a cada leitura. Corrigir um gol no histórico corrige tudo sem migração de dados.
- **Fila offline idempotente.** Cada comando ao vivo leva `version`, `command_id` (UUID) e o horário do celular. O servidor reconhece reenvios pelo recibo, recusa versões desatualizadas e comandos fora da janela de 12 h.
- **Concorrência.** Escritas da quadra passam por `pg_advisory_xact_lock` e trava de linha, com controle otimista por versão. Os testes de concorrência rodam contra PostgreSQL no CI.
- **Migrations verificadas.** Alembic aplica as migrations ao iniciar, e um teste compara o banco gerado por elas com os modelos do SQLAlchemy.
- **Segurança.** Argon2 para senha, sessão em cookie httpOnly com expiração por inatividade, CSRF por token, bloqueio progressivo de login, cabeçalhos de segurança (CSP, HSTS) e auditoria de toda ação do admin.
- **Front sem build.** HTML, CSS e JavaScript com módulos ES nativos. Os cálculos de exibição (`metrics.js`) e a simulação local das regras usada offline (`live/engine.js`) não dependem do DOM e são testados no Node.

## Stack

| Camada | Tecnologia |
|---|---|
| Back-end | Python 3.12, FastAPI, SQLAlchemy 2, Alembic, Pydantic 2 |
| Banco | PostgreSQL (Neon em produção), SQLite nos testes locais |
| Front-end | HTML, CSS e JavaScript sem framework, service worker |
| Qualidade | pytest, node:test, ruff, GitHub Actions |
| Deploy | Docker no Render, publicado a cada push na `main` |

## Estrutura

```
backend/
  app/
    main.py          app, middlewares, cabeçalhos de segurança e erros
    match.py         regras da noite e da partida (puras)
    stats.py         XP, níveis, ranking e melhor da noite
    profiles.py      perfil e conquistas
    security.py      sessão, CSRF e bloqueio de login
    models.py        tabelas
    schemas.py       validação das requisições
    routes/          auth, players, public, vote, live, admin
  migrations/        Alembic
frontend/
  js/live/           quadra ao vivo: estado, regras locais, fila offline, placar
  js/                demais telas e componentes compartilhados
  sw.js              cache offline da quadra
tests/
  backend/           pytest
  frontend/          node:test
docs/                guia de funcionamento e imagens
scripts/             backup e teste de restauração (PowerShell)
```

## Rodando localmente

Com Docker:

```bash
cp .env.example .env        # troque as senhas; a do admin precisa de 12+ caracteres
docker compose up -d --build
```

Abra http://localhost:8000.

### Variáveis de ambiente

| Variável | Uso |
|---|---|
| `DATABASE_URL` | Endereço do Postgres (`postgresql+psycopg://...`) |
| `ADMIN_USER`, `ADMIN_PASSWORD` | O único administrador; a senha vem sempre do ambiente |
| `APP_ENV=production` | Desliga `/docs` e liga HSTS |
| `COOKIE_SECURE=true` | Cookies só por HTTPS (obrigatório em produção) |
| `TRUST_PROXY=true` | Usa o IP repassado pelo proxy do Render no bloqueio de login |

## Testes e qualidade

```bash
pip install -r backend/requirements-dev.txt
ruff check backend tests && ruff format --check backend tests
pytest                       # back-end no SQLite
TEST_DATABASE_URL=postgresql+psycopg://... pytest   # inclui os testes de concorrência
node --test 'tests/frontend/*.test.mjs'
```

O CI roda tudo isso a cada push e pull request, com um PostgreSQL de serviço.

## Banco e migrations

O app aplica as migrations pendentes ao iniciar. Para mudar o esquema: altere `models.py`, rode `alembic revision --autogenerate -m "descrição"` com `DATABASE_URL` definido, revise o arquivo gerado e rode os testes. `test_modelos_e_migrations_estao_iguais` falha se modelos e migrations divergirem.

## Backup

- `GET /api/admin/export` (logado como admin) baixa um JSON com jogadores, noites e votos.
- `scripts/backup-producao.ps1` grava um `pg_dump` do banco de produção em `backups/`; `scripts/testar-backup.ps1` restaura num Postgres temporário e confere os dados.
- Zerar a temporada guarda antes uma cópia completa em `audit_log` (ação `temporada.zerar`).

## API

Toda escrita de admin exige a sessão e o cabeçalho `X-CSRF-Token`. Erros vêm como `{"detail": "mensagem", "fields": [...]}`.

| Método e rota | Acesso | Descrição |
|---|---|---|
| `POST /api/login`, `POST /api/logout`, `GET /api/me` | público / admin | Sessão por cookie httpOnly |
| `GET /api/players` | público | Lista; visitante vê só o apelido |
| `POST /api/players`, `PUT /api/players/{id}` | admin | Cadastro e edição |
| `GET /api/players/{id}/profile` | público | Perfil, XP, conquistas e histórico |
| `GET /api/live` | público | Noite atual com o horário do servidor |
| `POST /api/live` | admin | Comandos: `create`, `teams`, `next`, `start`, `pause`, `resume`, `end`, `goal`, `edit`, `undo`, `card`, `uncard`, `close`, `expire` |
| `GET /api/nights` | público | Histórico paginado (`limit`, `before`) |
| `GET /api/rankings?period=night\|month\|year\|all` | público | Ranking |
| `GET`, `POST /api/nights/{id}/vote` | público | Votação do melhor da noite, um voto por aparelho |
| `POST /api/admin/vote/{night_id}/close` | admin | Encerra a votação antes das 2 h |
| `POST /api/admin/history/{night_id}` | admin | Corrige gol ou partida de noite encerrada |
| `POST /api/admin/reset` | admin | Zera a temporada (exige `ZERAR`) |
| `GET /api/admin/export` | admin | Backup em JSON |
| `GET /api/health` | público | Healthcheck |

## Regras do jogo

- Tempo único de 7 minutos; quem fizer 2 gols vence na hora.
- XP: gol 30, assistência 20, vitória 10, melhor da noite 50. Níveis: Bronze (0), Prata (300), Ouro (800), Diamante (1500), Lenda (3000).
- O segundo amarelo na partida vira vermelho. O vermelho tira o jogador por 2 minutos de jogo; se o time dele sofrer gol antes, a punição acaba e ele volta. Cartão não altera XP.
- Ao chegar aos 7 minutos, a partida aparece encerrada com `provisional: true` até o admin confirmar; comandos offline com horário anterior ainda entram.
- A votação do melhor da noite abre ao encerrar a noite e dura 2 h. Empate nos votos desempata pelo XP da noite.

O guia completo, em linguagem não técnica, está em [docs/COMO-FUNCIONA.md](docs/COMO-FUNCIONA.md).

## Licença

[MIT](LICENSE) © Estevão Silva
