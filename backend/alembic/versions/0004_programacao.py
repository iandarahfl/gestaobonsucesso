"""SAPC: programação de internação e conferência com o e-SUS

Revision ID: 0004
Revises: 0003
Create Date: 2026-12-28 10:30:00
"""

from alembic import op
import sqlalchemy as sa


revision = "0004"
down_revision = "0003"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "programacao_internacao",
        sa.Column("id", sa.Integer(), primary_key=True),
        sa.Column("data_programada", sa.Date(), nullable=False),
        sa.Column("data_cirurgia", sa.Date()),
        sa.Column("tipo", sa.String(20), nullable=False),
        sa.Column("perfil", sa.String(30)),
        sa.Column("regulacao", sa.String(30)),
        sa.Column("prontuario", sa.String(20)),
        sa.Column("prontuario_chave", sa.String(20)),
        sa.Column("nome", sa.String(200)),
        sa.Column("idade", sa.String(20)),
        sa.Column("sexo", sa.String(10)),
        sa.Column("clinica", sa.String(80)),
        sa.Column("medico", sa.String(120)),
        sa.Column("procedimento", sa.String(300)),
        sa.Column("posicao_fila", sa.Integer()),
        sa.Column("data_insercao_fila", sa.Date()),
        sa.Column("provavel_alta", sa.Date()),
        sa.Column("leito_programado", sa.String(10)),
        sa.Column("leito_texto", sa.String(120)),
        sa.Column("nao_necessita_leito", sa.Boolean(), nullable=False, server_default=sa.false()),
        sa.Column("cancelada", sa.Boolean(), nullable=False, server_default=sa.false()),
        sa.Column("observacao", sa.String(500)),
        sa.Column("fora_programacao", sa.Boolean(), nullable=False, server_default=sa.false()),
        sa.Column("fila_id", sa.Integer(), sa.ForeignKey("fila_cirurgica.id", ondelete="SET NULL")),
        sa.Column("origem", sa.String(20), nullable=False, server_default="importacao"),
        sa.Column("importacao_id", sa.Integer(), sa.ForeignKey("importacoes.id")),
        sa.Column("desfecho_auto", sa.String(20), nullable=False, server_default="aguardando"),
        sa.Column("internacao_id", sa.Integer(), sa.ForeignKey("internacoes.id", ondelete="SET NULL")),
        sa.Column("data_internacao", sa.Date()),
        sa.Column("leito_real", sa.String(10)),
        sa.Column("especialidade_real", sa.String(120)),
        sa.Column("controle_desfecho", sa.String(20)),
        sa.Column("controle_clinica", sa.String(80)),
        sa.Column("controle_leito", sa.String(10)),
        sa.Column("controle_obs", sa.String(500)),
        sa.Column("desfecho_manual", sa.String(20)),
        sa.Column("motivo_nao_internacao", sa.String(60)),
        sa.Column("folha_devolvida", sa.Boolean()),
        sa.Column("documento_devolvido", sa.Boolean()),
        sa.Column("obs_conferencia", sa.String(500)),
        sa.Column("conferido_em", sa.DateTime()),
        sa.Column("conferido_por_id", sa.Integer(), sa.ForeignKey("usuarios.id")),
        sa.Column("criado_em", sa.DateTime(), nullable=False),
        sa.Column("atualizado_em", sa.DateTime(), nullable=False),
    )
    op.create_index("ix_programacao_internacao_data_programada", "programacao_internacao", ["data_programada"])
    op.create_index("ix_programacao_internacao_tipo", "programacao_internacao", ["tipo"])
    op.create_index("ix_programacao_internacao_clinica", "programacao_internacao", ["clinica"])
    op.create_index("ix_programacao_internacao_prontuario_chave", "programacao_internacao", ["prontuario_chave"])
    op.create_index("ix_programacao_internacao_fila_id", "programacao_internacao", ["fila_id"])
    op.create_index("ix_programacao_internacao_desfecho_auto", "programacao_internacao", ["desfecho_auto"])
    op.create_index("ix_prog_data_pront", "programacao_internacao", ["data_programada", "prontuario_chave"])


def downgrade() -> None:
    op.drop_table("programacao_internacao")
