from pathlib import Path
from alembic import command
from alembic.config import Config
from sqlalchemy import inspect, text

BASELINE = '0001'
SCRIPTS = Path(__file__).resolve().parents[1] / 'migrations'


def migrate(engine):
    """Aplica as migrations pendentes; um banco anterior a elas é marcado como baseline."""
    config = Config()
    config.set_main_option('script_location', str(SCRIPTS))
    with engine.begin() as conn:
        if conn.dialect.name == 'postgresql':
            conn.execute(text('SELECT pg_advisory_xact_lock(726203)'))
        config.attributes['connection'] = conn
        tables = inspect(conn).get_table_names()
        if 'players' in tables and 'alembic_version' not in tables:
            command.stamp(config, BASELINE)
        command.upgrade(config, 'head')
