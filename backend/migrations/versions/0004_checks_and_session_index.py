"""Restrições de integridade (posição e contagem) e índice para limpar sessões vencidas."""
from alembic import op

revision = '0004'
down_revision = '0003'
branch_labels = None
depends_on = None


def upgrade():
    # batch_alter_table recria a tabela no SQLite, que não aceita ADD CONSTRAINT; no Postgres é ALTER comum.
    with op.batch_alter_table('players') as table:
        table.create_check_constraint('ck_players_position', "position IN ('linha', 'goleiro')")
    with op.batch_alter_table('login_attempts') as table:
        table.create_check_constraint('ck_login_attempts_count', 'count >= 0')
    op.create_index('ix_auth_sessions_expires', 'auth_sessions', ['expires'])


def downgrade():
    op.drop_index('ix_auth_sessions_expires', 'auth_sessions')
    with op.batch_alter_table('login_attempts') as table:
        table.drop_constraint('ck_login_attempts_count', type_='check')
    with op.batch_alter_table('players') as table:
        table.drop_constraint('ck_players_position', type_='check')
