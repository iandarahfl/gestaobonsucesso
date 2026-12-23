"""SAPC: catálogo de itens de prontidão, itens por paciente e histórico

Revision ID: 0003
Revises: 0002
Create Date: 2026-12-23 13:00:00
"""

from alembic import op
import sqlalchemy as sa


revision = "0003"
down_revision = "0002"
branch_labels = None
depends_on = None

ITENS_INICIAIS = [
    ("risco", "Risco cirúrgico", 1),
    ("consulta", "Consultas PO", 1),
    ("exame", "USG", 1),
    ("exame", "Sangue", 2),
    ("exame", "ECG", 3),
    ("exame", "TC", 4),
    ("exame", "RM", 5),
]


def upgrade() -> None:
    cat = op.create_table(
        "sapc_catalogo",
        sa.Column("id", sa.Integer(), nullable=False),
        sa.Column("grupo", sa.String(length=20), nullable=False),
        sa.Column("nome", sa.String(length=80), nullable=False),
        sa.Column("validade_dias", sa.Integer(), nullable=False, server_default="180"),
        sa.Column("ordem", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("ativo", sa.Boolean(), nullable=False, server_default=sa.true()),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint("grupo", "nome"),
    )
    op.create_index("ix_sapc_catalogo_grupo", "sapc_catalogo", ["grupo"])
    op.bulk_insert(cat, [{"grupo": g, "nome": n, "validade_dias": 180, "ordem": o, "ativo": True}
                         for g, n, o in ITENS_INICIAIS])
    op.create_table(
        "sapc_itens",
        sa.Column("id", sa.Integer(), nullable=False),
        sa.Column("fila_id", sa.Integer(), sa.ForeignKey("fila_cirurgica.id", ondelete="CASCADE"), nullable=False),
        sa.Column("catalogo_id", sa.Integer(), sa.ForeignKey("sapc_catalogo.id"), nullable=False),
        sa.Column("situacao", sa.String(length=20), nullable=False),
        sa.Column("data_agendada", sa.Date(), nullable=True),
        sa.Column("data_realizacao", sa.Date(), nullable=True),
        sa.Column("validade_dias", sa.Integer(), nullable=True),
        sa.Column("observacao", sa.String(length=300), nullable=True),
        sa.Column("criado_em", sa.DateTime(), nullable=False),
        sa.Column("atualizado_em", sa.DateTime(), nullable=False),
        sa.Column("atualizado_por_id", sa.Integer(), sa.ForeignKey("usuarios.id"), nullable=True),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint("fila_id", "catalogo_id"),
    )
    op.create_index("ix_sapc_itens_fila_id", "sapc_itens", ["fila_id"])
    op.create_index("ix_sapc_itens_catalogo_id", "sapc_itens", ["catalogo_id"])
    op.create_table(
        "sapc_historico",
        sa.Column("id", sa.Integer(), nullable=False),
        sa.Column("fila_id", sa.Integer(), sa.ForeignKey("fila_cirurgica.id", ondelete="CASCADE"), nullable=False),
        sa.Column("item_nome", sa.String(length=80), nullable=False),
        sa.Column("acao", sa.String(length=20), nullable=False),
        sa.Column("situacao_anterior", sa.String(length=20), nullable=True),
        sa.Column("situacao_nova", sa.String(length=20), nullable=True),
        sa.Column("detalhe", sa.String(length=300), nullable=True),
        sa.Column("usuario_id", sa.Integer(), sa.ForeignKey("usuarios.id"), nullable=True),
        sa.Column("criado_em", sa.DateTime(), nullable=False),
        sa.PrimaryKeyConstraint("id"),
    )
    op.create_index("ix_sapc_historico_fila_id", "sapc_historico", ["fila_id"])


def downgrade() -> None:
    op.drop_table("sapc_historico")
    op.drop_table("sapc_itens")
    op.drop_table("sapc_catalogo")
