from datetime import datetime

from fastapi import APIRouter, Depends, File, Form, HTTPException, UploadFile
from sqlalchemy import select
from sqlalchemy.orm import Session

from .. import models as m
from ..config import get_settings
from ..db import get_db
from ..deps import exigir, usuario_atual
from ..importers.servico import TIPOS_SAPC, importar_arquivo
from ..importers.tipos import ErroImportacao
from ..schemas import ImportacaoOut

router = APIRouter(prefix="/api/importacoes", tags=["importações"])

DESCRICOES = {
    "fila": "Fila cirúrgica (SMSRio)",
    "cirurgias": "Extração do período das salas cirúrgicas (SMSRio)",
    "leitos_hospitalar": "Relação de leitos hospitalares (SMSRio)",
    "leitos_emergencia": "Relação de leitos da emergência (SMSRio)",
    "movimentacao": "Histórico de movimentação (SMSRio, até 7 dias)",
    "internacoes": "Relatório de internação (e-SUS Report)",
    "impedimentos": "Histórico de impedimentos de leitos (SMSRio, até 31 dias)",
    "programacao": "Programação de internação do SAPC (planilha do mês, uma aba por dia)",
    "controle_eletivas": "Controle de transferências, aba Internações eletivas",
}


def _out(i: m.Importacao) -> ImportacaoOut:
    o = ImportacaoOut.model_validate(i)
    o.usuario_nome = i.usuario.nome if i.usuario else None
    return o


@router.get("/tipos")
def tipos(_: m.Usuario = Depends(usuario_atual)):
    return [{"tipo": k, "descricao": v} for k, v in DESCRICOES.items()]


@router.get("", response_model=list[ImportacaoOut])
def listar(limite: int = 100, _: m.Usuario = Depends(usuario_atual), db: Session = Depends(get_db)):
    q = select(m.Importacao).order_by(m.Importacao.id.desc()).limit(min(limite, 500))
    return [_out(i) for i in db.scalars(q)]


@router.get("/ultimas")
def ultimas(_: m.Usuario = Depends(usuario_atual), db: Session = Depends(get_db)):
    """Última importação concluída de cada tipo (mostrada no topo das telas)."""
    res = {}
    for tipo in DESCRICOES:
        i = db.scalar(
            select(m.Importacao)
            .where(m.Importacao.tipo == tipo, m.Importacao.status == "concluida")
            # Mais recente pelo conteúdo: data do censo (leitos) ou fim do período (relatórios por período);
            # sem nenhum dos dois (fila), a última enviada. Nulos por último: no Postgres DESC põe nulos primeiro.
            .order_by(m.Importacao.referencia.desc().nulls_last(), m.Importacao.periodo_fim.desc().nulls_last(),
                      m.Importacao.id.desc())
            .limit(1)
        )
        res[tipo] = _out(i).model_dump() if i else None
    return res


@router.post("", response_model=ImportacaoOut, status_code=201)
async def enviar(
    arquivo: UploadFile = File(...),
    tipo: m.TipoImportacao | None = Form(None),
    referencia: datetime | None = Form(None),
    u: m.Usuario = Depends(exigir(*(m.PERFIS_IMPORTACAO | m.PERFIS_SAPC))),
    db: Session = Depends(get_db),
):
    conteudo = await arquivo.read()
    limite = get_settings().max_upload_mb * 1024 * 1024
    if len(conteudo) > limite:
        raise HTTPException(413, f"Arquivo maior que {get_settings().max_upload_mb} MB.")
    try:
        permitidos = None if u.perfil in {p.value for p in m.PERFIS_IMPORTACAO} else TIPOS_SAPC
        imp = importar_arquivo(db, conteudo, arquivo.filename or "arquivo", u, tipo, referencia, permitidos)
    except ErroImportacao as exc:
        raise HTTPException(422, str(exc))
    return _out(imp)
