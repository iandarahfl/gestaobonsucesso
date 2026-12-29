"""Orquestra uma importação: registra, lê, detecta o tipo, grava e audita."""

import hashlib
from datetime import datetime

from sqlalchemy.orm import Session

from .. import models as m
from .fontes import detectar_tipo, executar, separar_emergencia
from .programacao import conferir, importar_controle, importar_programacao, ler_planilha_sapc
from .leitura import ler_tabela
from .tipos import ErroImportacao
from ..relogio import agora as agora_local


TIPOS_CONFERENCIA = {m.TipoImportacao.INTERNACOES, m.TipoImportacao.PROGRAMACAO, m.TipoImportacao.CONTROLE_ELETIVAS}
TIPOS_SAPC = {m.TipoImportacao.PROGRAMACAO, m.TipoImportacao.CONTROLE_ELETIVAS}


def _executar_registro(db: Session, tipo: m.TipoImportacao, bruto, nome_arquivo: str, sha: str,
                       usuario: m.Usuario | None, referencia: datetime | None) -> m.Importacao:
    imp = m.Importacao(
        tipo=tipo.value,
        arquivo_nome=nome_arquivo[:255],
        arquivo_sha256=sha,
        usuario_id=usuario.id if usuario else None,
        referencia=referencia or agora_local().replace(microsecond=0),
    )
    db.add(imp)
    db.flush()
    if tipo == m.TipoImportacao.PROGRAMACAO:
        r = importar_programacao(db, bruto, imp)
    elif tipo == m.TipoImportacao.CONTROLE_ELETIVAS:
        r = importar_controle(db, bruto, imp)
    else:
        r = executar(db, tipo, bruto, imp)
    if tipo in TIPOS_CONFERENCIA:
        db.flush()
        c = conferir(db)
        if c and not (c.get("internou") or c.get("leito_virtual") or c.get("nao_internou")):
            r.avisos.append("A conferência com o e-SUS sai quando o relatório de internação do mesmo período for enviado.")
        elif c:
            r.avisos.append(
                f"Conferência da programação refeita: {c.get('internou', 0)} internaram, {c.get('leito_virtual', 0)} em leito virtual, "
                f"{c.get('nao_internou', 0)} não internaram e {c.get('aguardando', 0) + c.get('sem_esus', 0)} aguardam o e-SUS.")
    imp.status = "concluida"
    imp.concluido_em = agora_local()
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
    permitidos: set[m.TipoImportacao] | None = None,
) -> m.Importacao:
    sapc = ler_planilha_sapc(conteudo)
    if sapc:
        detectado, bruto = sapc
    else:
        bruto = ler_tabela(conteudo, nome_arquivo)
        detectado = detectar_tipo(bruto)
    if permitidos is not None and detectado not in permitidos:
        raise ErroImportacao("Seu perfil só importa a programação de internação e o controle de internações eletivas.")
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
