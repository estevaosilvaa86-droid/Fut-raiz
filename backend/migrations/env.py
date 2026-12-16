import os
from alembic import context
from sqlalchemy import create_engine
from backend.app.main import Base

target_metadata = Base.metadata


def run(connection):
    context.configure(connection=connection, target_metadata=target_metadata)
    with context.begin_transaction():
        context.run_migrations()


connection = context.config.attributes.get('connection')
if connection is not None:
    run(connection)
else:
    with create_engine(os.environ['DATABASE_URL']).connect() as conn:
        run(conn)
        conn.commit()
