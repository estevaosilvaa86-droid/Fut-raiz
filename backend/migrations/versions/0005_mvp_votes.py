"""Votos do melhor da noite (um por celular e noite)."""
from alembic import op
import sqlalchemy as sa

revision = '0005'
down_revision = '0004'
branch_labels = None
depends_on = None


def upgrade():
    op.create_table('mvp_votes',
        sa.Column('id', sa.Integer(), primary_key=True),
        sa.Column('night_id', sa.Integer(), sa.ForeignKey('futsal_nights.id'), nullable=False),
        sa.Column('voter', sa.String(64), nullable=False),
        sa.Column('player_id', sa.Integer(), nullable=False),
        sa.Column('at', sa.DateTime(timezone=True), nullable=False),
        sa.UniqueConstraint('night_id', 'voter', name='uq_mvp_votes_night_voter'))
    op.create_index('ix_mvp_votes_night_id', 'mvp_votes', ['night_id'])


def downgrade():
    op.drop_table('mvp_votes')
