"""Esquema que existia antes das migrations (criado por create_all)."""
from alembic import op
import sqlalchemy as sa

revision = '0001'
down_revision = None
branch_labels = None
depends_on = None


def upgrade():
    op.create_table('players',
        sa.Column('id', sa.Integer(), primary_key=True),
        sa.Column('name', sa.String(100), nullable=False),
        sa.Column('nickname', sa.String(60), nullable=False),
        sa.Column('position', sa.String(10), nullable=False),
        sa.Column('photo', sa.String(2048), nullable=True),
        sa.Column('active', sa.Boolean(), nullable=False))
    op.create_table('users',
        sa.Column('username', sa.String(100), primary_key=True),
        sa.Column('password', sa.String(500), nullable=False))
    op.create_table('auth_sessions',
        sa.Column('token', sa.String(64), primary_key=True),
        sa.Column('csrf', sa.String(64), nullable=False),
        sa.Column('expires', sa.DateTime(timezone=True), nullable=False))
    op.create_table('login_attempts',
        sa.Column('key', sa.String(64), primary_key=True),
        sa.Column('count', sa.Integer(), nullable=False),
        sa.Column('until', sa.DateTime(timezone=True), nullable=False))
    op.create_table('futsal_nights',
        sa.Column('id', sa.Integer(), primary_key=True),
        sa.Column('data', sa.JSON(), nullable=False))


def downgrade():
    for table in ('futsal_nights', 'login_attempts', 'auth_sessions', 'users', 'players'):
        op.drop_table(table)
