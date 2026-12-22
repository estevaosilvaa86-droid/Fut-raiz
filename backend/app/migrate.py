"""Migrations: atualiza a estrutura do banco sozinho, toda vez que o app inicia."""

from pathlib import Path

from alembic import command
from alembic.config import Config
from sqlalchemy import inspect, text

BASELINE = '0001'
SCRIPTS = Path(__file__).resolve().parents[1] / 'migrations'


def alembic_config(conn):
    """Configuração do Alembic usando a conexão já aberta (e travada) pelo migrate()."""
    config = Config()
    config.set_main_option('script_location', str(SCRIPTS))
    config.attributes['connection'] = conn
    return config


def migrate(engine):
    """Aplica as migrations pendentes; um banco anterior a elas é marcado como baseline."""
    with engine.begin() as conn:
        if conn.dialect.name == 'postgresql':
            conn.execute(text('SELECT pg_advisory_xact_lock(726203)'))
        config = alembic_config(conn)
        tables = inspect(conn).get_table_names()
        if 'players' in tables and 'alembic_version' not in tables:
            command.stamp(config, BASELINE)
        command.upgrade(config, 'head')
