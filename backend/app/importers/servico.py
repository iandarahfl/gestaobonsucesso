"""Orquestra uma importação: registra, lê, detecta o tipo, grava e audita."""

import hashlib
from datetime import datetime

from sqlalchemy.orm import Session

from .. import models as m
from .fontes import detectar_tipo, executar
from .leitura import ler_tabela
from .tipos import ErroImportacao


def importar_arquivo(
    db: Session,
    conteudo: bytes,
    nome_arquivo: str,
    usuario: m.Usuario | None = None,
    tipo: m.TipoImportacao | None = None,
    referencia: datetime | None = None,
) -> m.Importacao:
    bruto = ler_tabela(conteudo, nome_arquivo)
    detectado = detectar_tipo(bruto)
    if tipo and tipo != detectado:
        raise ErroImportacao(f"O arquivo parece ser do tipo '{detectado.value}', e não '{tipo.value}'.")
    imp = m.Importacao(
        tipo=detectado.value,
        arquivo_nome=nome_arquivo[:255],
        arquivo_sha256=hashlib.sha256(conteudo).hexdigest(),
        usuario_id=usuario.id if usuario else None,
        referencia=referencia or datetime.now().replace(microsecond=0),
    )
    db.add(imp)
    db.flush()
    try:
        r = executar(db, detectado, bruto, imp)
    except Exception:
        db.rollback()
        raise
    imp.status = "concluida"
    imp.concluido_em = datetime.now()
    imp.linhas_lidas, imp.inseridas, imp.atualizadas = r.linhas_lidas, r.inseridas, r.atualizadas
    imp.removidas, imp.ignoradas = r.removidas, r.ignoradas
    imp.periodo_inicio, imp.periodo_fim = r.periodo_inicio, r.periodo_fim
    imp.mensagem = " ".join(r.avisos) or None
    db.add(m.Auditoria(usuario_id=imp.usuario_id, acao="importacao", entidade="importacoes",
                       entidade_id=str(imp.id), detalhes={"tipo": imp.tipo, "arquivo": imp.arquivo_nome,
                                                          "inseridas": r.inseridas, "atualizadas": r.atualizadas}))
    db.commit()
    return imp
