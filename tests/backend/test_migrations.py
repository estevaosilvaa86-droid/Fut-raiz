import tempfile
from pathlib import Path

from alembic.autogenerate import compare_metadata
from alembic.migration import MigrationContext
from sqlalchemy import create_engine, inspect, text

from backend.app.main import Base
from alembic import command

from backend.app.migrate import BASELINE, alembic_config, migrate


def fresh_engine():
    return create_engine(f"sqlite:///{(Path(tempfile.mkdtemp()) / 'm.db').as_posix()}")


def version(engine):
    with engine.connect() as conn:
        return conn.execute(text('SELECT version_num FROM alembic_version')).scalar()


def test_banco_vazio_recebe_todas_as_tabelas():
    engine = fresh_engine()
    migrate(engine)
    assert version(engine) == '0003'
    assert set(Base.metadata.tables) <= set(inspect(engine).get_table_names())


def test_banco_anterior_as_migrations_preserva_dados():
    engine = fresh_engine()
    with engine.begin() as conn:  # o esquema de antes das migrations, sem controle de versão
        command.upgrade(alembic_config(conn), BASELINE)
        conn.execute(text('DROP TABLE alembic_version'))
        conn.execute(text("INSERT INTO players (name, nickname, position, active) VALUES ('A', 'A', 'linha', 1)"))
    migrate(engine)
    assert version(engine) == '0003'
    assert inspect(engine).has_table('audit_log')
    with engine.connect() as conn:
        assert conn.execute(text('SELECT count(*) FROM players')).scalar() == 1


def test_migrar_duas_vezes_nao_muda_nada():
    engine = fresh_engine()
    migrate(engine)
    migrate(engine)
    assert version(engine) == '0003'


def test_modelos_e_migrations_estao_iguais():
    engine = fresh_engine()
    migrate(engine)
    with engine.connect() as conn:
        diff = compare_metadata(MigrationContext.configure(conn), Base.metadata)
    assert diff == []
