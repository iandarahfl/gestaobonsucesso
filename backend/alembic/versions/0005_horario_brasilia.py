"""Horários gravados pelo sistema passam do UTC do servidor para o horário de Brasília.

Até aqui datetime.now() rodava em UTC (3 horas a mais). As datas vindas dos relatórios
(ex.: referência do censo, tirada do título) já estavam no horário local e não mudam.

Revision ID: 0005
Revises: 0004
"""
from alembic import op

revision = "0005"
down_revision = "0004"
branch_labels = None
depends_on = None

COLUNAS = {
    "usuarios": ["criado_em", "ultimo_acesso"],
    "auditoria": ["criado_em"],
    "importacoes": ["iniciado_em", "concluido_em"],
    "fila_cirurgica": ["atualizado_em"],
    "fila_status_historico": ["registrado_em"],
    "fila_observacoes": ["criado_em"],
    "sapc_itens": ["criado_em", "atualizado_em"],
    "sapc_historico": ["criado_em"],
    "impedimentos_leito": ["atualizado_em"],
    "internacoes": ["atualizado_em"],
    "programacao_internacao": ["criado_em", "atualizado_em", "conferido_em"],
}


def _deslocar(horas: int) -> None:
    dialeto = op.get_bind().dialect.name
    def soma(c: str) -> str:
        return f"{c} + interval '{horas} hours'" if dialeto == "postgresql" else f"datetime({c}, '{horas:+d} hours')"
    # referência das importações que não vêm de censo foi gravada com o relógio do servidor
    op.execute(f"UPDATE importacoes SET referencia = {soma('referencia')} WHERE referencia IS NOT NULL "
               "AND tipo NOT IN ('leitos_hospitalar', 'leitos_emergencia')")
    for tabela, cols in COLUNAS.items():
        op.execute(f"UPDATE {tabela} SET " + ", ".join(f"{c} = {soma(c)}" for c in cols))


def upgrade() -> None:
    _deslocar(-3)


def downgrade() -> None:
    _deslocar(3)
