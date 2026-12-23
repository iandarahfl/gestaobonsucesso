"""histórico de impedimentos de leitos

Revision ID: 0002
Revises: 0001
Create Date: 2026-12-23 09:00:00
"""

from alembic import op
import sqlalchemy as sa


revision = "0002"
down_revision = "0001"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "impedimentos_leito",
        sa.Column("id", sa.Integer(), nullable=False),
        sa.Column("chave", sa.String(length=120), nullable=False),
        sa.Column("enfermaria_num", sa.String(length=10), nullable=False),
        sa.Column("leito", sa.String(length=10), nullable=False),
        sa.Column("setor", sa.String(length=120), nullable=True),
        sa.Column("tipo_clinico", sa.String(length=120), nullable=True),
        sa.Column("data_impedimento", sa.Date(), nullable=False),
        sa.Column("motivo", sa.String(length=160), nullable=True),
        sa.Column("data_liberacao", sa.Date(), nullable=True),
        sa.Column("motivo_liberacao", sa.String(length=200), nullable=True),
        sa.Column("importacao_id", sa.Integer(), nullable=True),
        sa.Column("atualizado_em", sa.DateTime(), nullable=False),
        sa.ForeignKeyConstraint(["importacao_id"], ["importacoes.id"]),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint("chave"),
    )
    op.create_index("ix_impedimentos_leito_enfermaria_num", "impedimentos_leito", ["enfermaria_num"])
    op.create_index("ix_impedimentos_leito_data_impedimento", "impedimentos_leito", ["data_impedimento"])
    op.create_index("ix_impedimentos_leito_data_liberacao", "impedimentos_leito", ["data_liberacao"])


def downgrade() -> None:
    op.drop_table("impedimentos_leito")
