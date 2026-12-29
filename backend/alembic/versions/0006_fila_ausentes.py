"""Solicitações que sumiram da exportação do SMSRio saem da fila.

Revision ID: 0006
Revises: 0005
"""
from alembic import op

revision = "0006"
down_revision = "0005"
branch_labels = None
depends_on = None

MOTIVO = "Fora da última exportação do SMSRio"


def upgrade() -> None:
    op.execute("UPDATE fila_cirurgica SET data_saida = CAST(COALESCE((SELECT MAX(i.iniciado_em) FROM importacoes i WHERE i.tipo = 'fila'), "
               f"CURRENT_TIMESTAMP) AS DATE), motivo_saida = '{MOTIVO}' WHERE presente_ultima_importacao = false AND data_saida IS NULL")


def downgrade() -> None:
    op.execute(f"UPDATE fila_cirurgica SET data_saida = NULL, motivo_saida = NULL WHERE motivo_saida = '{MOTIVO}'")
