"""Último uso da sessão, para expirar por inatividade."""
from alembic import op
import sqlalchemy as sa

revision = '0003'
down_revision = '0002'
branch_labels = None
depends_on = None


def upgrade():
    op.add_column('auth_sessions', sa.Column('last_seen', sa.DateTime(timezone=True), nullable=True))


def downgrade():
    op.drop_column('auth_sessions', 'last_seen')
