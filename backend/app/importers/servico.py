"""Orquestra uma importação: registra, lê, detecta o tipo, grava e audita."""

import hashlib
from datetime import datetime

from sqlalchemy.orm import Session

from .. import models as m
from .fontes import detectar_tipo, executar, separar_emergencia
from .leitura import ler_tabela
from .tipos import ErroImportacao


def _executar_registro(db: Session, tipo: m.TipoImportacao, bruto, nome_arquivo: str, sha: str,
                       usuario: m.Usuario | None, referencia: datetime | None) -> m.Importacao:
    imp = m.Importacao(
        tipo=tipo.value,
        arquivo_nome=nome_arquivo[:255],
        arquivo_sha256=sha,
        usuario_id=usuario.id if usuario else None,
        referencia=referencia or datetime.now().replace(microsecond=0),
    )
    db.add(imp)
    db.flush()
    r = executar(db, tipo, bruto, imp)
    imp.status = "concluida"
    imp.concluido_em = datetime.now()
    imp.linhas_lidas, imp.inseridas, imp.atualizadas = r.linhas_lidas, r.inseridas, r.atualizadas
    imp.removidas, imp.ignoradas = r.removidas, r.ignoradas
    imp.periodo_inicio, imp.periodo_fim = r.periodo_inicio, r.periodo_fim
    imp.mensagem = " ".join(r.avisos) or None
    db.add(m.Auditoria(usuario_id=imp.usuario_id, acao="importacao", entidade="importacoes",
                       entidade_id=str(imp.id), detalhes={"tipo": imp.tipo, "arquivo": imp.arquivo_nome,
                                                          "inseridas": r.inseridas, "atualizadas": r.atualizadas}))
    return imp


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
    sha = hashlib.sha256(conteudo).hexdigest()
    emerg = None
    if detectado == m.TipoImportacao.LEITOS_HOSPITALAR:
        # Arquivo unificado: relação hospitalar com as macas da emergência coladas embaixo.
        bruto, emerg = separar_emergencia(bruto)
    try:
        imp = _executar_registro(db, detectado, bruto, nome_arquivo, sha, usuario, referencia)
        if emerg is not None:
            imp_e = _executar_registro(db, m.TipoImportacao.LEITOS_EMERGENCIA, emerg,
                                       f"{nome_arquivo} (emergência)", sha, usuario, referencia)
            aviso = f"O arquivo também trazia a emergência: {imp_e.inseridas} macas importadas como relação da emergência."
            imp.mensagem = f"{imp.mensagem} {aviso}" if imp.mensagem else aviso
    except Exception:
        db.rollback()
        raise
    db.commit()
    return imp
