from dataclasses import dataclass, field
from datetime import date


class ErroImportacao(Exception):
    """Erro com mensagem para o usuário (arquivo errado, cabeçalho ausente etc.)."""


@dataclass
class Resultado:
    linhas_lidas: int = 0
    inseridas: int = 0
    atualizadas: int = 0
    removidas: int = 0
    ignoradas: int = 0
    periodo_inicio: date | None = None
    periodo_fim: date | None = None
    avisos: list[str] = field(default_factory=list)
