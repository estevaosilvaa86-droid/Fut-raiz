# Fut Raiz

Sistema do futsal amador: jogadores, partida ao vivo, ranking de XP, perfis e histórico.

- **Back-end:** FastAPI, SQLAlchemy 2 e Alembic sobre PostgreSQL ([backend/app](backend/app)).
- **Front-end:** HTML, CSS e JavaScript sem build ([frontend](frontend)).
- **Produção:** o app roda no Render (Docker, publica a cada push na `main`). O banco fica na Neon.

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
python -m pytest          # back-end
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
| `POST /api/admin/history/{night_id}` | admin | Corrige gol ou partida de noite encerrada |
| `POST /api/admin/reset` | admin | Zera a temporada (exige `ZERAR`) |
| `GET /api/admin/export` | admin | Backup em JSON |
| `GET /api/health` | público | Healthcheck |

**Regras da partida:**
- Tempo único de 7 minutos; quem fizer 2 gols vence na hora.
- Gol vale 30 XP, assistência 20 e vitória 10.
- Níveis: Bronze (0), Prata (300), Ouro (800), Diamante (1500) e Lenda (3000).
- Cartões: amarelo ou vermelho (`card` com `team`, `player`, `color`). O segundo amarelo do jogador na partida vira vermelho. O vermelho expulsa o jogador da partida e deixa o time 2 minutos de jogo em punição. Cartão não mexe no XP.
- Todo comando ao vivo leva `version`, `command_id` (UUID) e `at`. Um comando repetido não é aplicado duas vezes.
