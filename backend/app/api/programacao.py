"""SAPC: programação de internação do dia e conferência com o e-SUS (fase 2a).

A programação entra pela importação da planilha do mês; o desfecho automático vem da conferência
com o relatório de internação do e-SUS (ver importers/programacao.py). A conferência manual registra o
desfecho quando o automático erra, o motivo de não internação e a devolução dos documentos.
"""

from collections import Counter, defaultdict
from datetime import date, datetime, timedelta

from fastapi import APIRouter, Depends, HTTPException, Query
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.orm import Session, selectinload

from .. import models as m
from ..db import get_db
from ..deps import exigir, mascarar_nome, usuario_atual, ve_identificacao
from ..importers.leitura import norm
from ..importers.programacao import JANELA_DEPOIS, MOTIVOS_NAO_INTERNACAO, conferir
from .sapc import status_fila
from .util import fim_do_mes

router = APIRouter(prefix="/api/sapc/programacao", tags=["sapc"])
conferente = exigir(*m.PERFIS_SAPC)
D = m.Desfecho

ROTULO_DESFECHO = {
    D.AGUARDANDO.value: "Aguardando",
    D.SEM_ESUS.value: "Sem e-SUS do dia",
    D.INTERNOU.value: "Internou",
    D.LEITO_VIRTUAL.value: "Leito virtual",
    D.NAO_INTERNOU.value: "Não internou",
    D.CANCELADA.value: "Cancelada",
}
ROTULO_TIPO = {"eletiva": "Eletivas", "tratamento_clinico": "Tratamento clínico", "emergencia": "Emergência"}
ROTULO_PENDENCIA = {
    "diverge_controle": "Sistema e controle discordam",
    "leito_diferente": "Internou em outro leito",
    "fora_programacao": "Internou fora da programação",
    "sem_motivo": "Não internou, sem motivo",
    "documentos": "Documento não devolvido",
}
EFETIVOS = {D.INTERNOU.value, D.LEITO_VIRTUAL.value}
FECHADOS = EFETIVOS | {D.NAO_INTERNOU.value}


def _mes(mes: str | None) -> tuple[date, date]:
    try:
        ano, mm = (int(x) for x in (mes or date.today().strftime("%Y-%m")).split("-"))
        return date(ano, mm, 1), fim_do_mes(ano, mm)
    except ValueError:
        raise HTTPException(422, "Mês no formato AAAA-MM.")


def pendencias(p: m.ProgramacaoInternacao) -> list[str]:
    out = []
    if p.fora_programacao:
        out.append("fora_programacao")
    if not p.desfecho_manual and not p.cancelada:
        auto = p.desfecho_auto
        if p.controle_desfecho and auto in FECHADOS and p.controle_desfecho != auto:
            out.append("diverge_controle")
        if auto == D.INTERNOU.value and p.leito_programado and p.leito_real and p.leito_programado != p.leito_real \
                and not p.nao_necessita_leito:
            out.append("leito_diferente")
    if p.desfecho == D.NAO_INTERNOU.value and not p.motivo_nao_internacao:
        out.append("sem_motivo")
    obs = norm(p.controle_obs)
    if p.folha_devolvida is False or p.documento_devolvido is False or (
            "NAO DEVOLV" in obs and p.folha_devolvida is None and p.documento_devolvido is None):
        out.append("documentos")
    return out


def _out(p: m.ProgramacaoInternacao, ident: bool, sapc: dict | None = None) -> dict:
    return {
        "id": p.id, "data_programada": p.data_programada, "data_cirurgia": p.data_cirurgia, "tipo": p.tipo,
        "perfil": p.perfil, "regulacao": p.regulacao,
        "prontuario": p.prontuario if ident else None, "nome": p.nome if ident else mascarar_nome(p.nome),
        "idade": p.idade, "sexo": p.sexo, "clinica": p.clinica, "medico": p.medico if ident else None,
        "procedimento": p.procedimento, "posicao_fila": p.posicao_fila, "data_insercao_fila": p.data_insercao_fila,
        "provavel_alta": p.provavel_alta, "leito_programado": p.leito_programado, "leito_texto": p.leito_texto,
        "nao_necessita_leito": p.nao_necessita_leito, "cancelada": p.cancelada, "observacao": p.observacao,
        "fora_programacao": p.fora_programacao, "fila_id": p.fila_id, "origem": p.origem,
        "desfecho": p.desfecho, "desfecho_auto": p.desfecho_auto, "desfecho_manual": p.desfecho_manual,
        "data_internacao": p.data_internacao, "leito_real": p.leito_real, "especialidade_real": p.especialidade_real,
        "controle_desfecho": p.controle_desfecho, "controle_clinica": p.controle_clinica,
        "controle_leito": p.controle_leito, "controle_obs": p.controle_obs,
        "motivo_nao_internacao": p.motivo_nao_internacao, "folha_devolvida": p.folha_devolvida,
        "documento_devolvido": p.documento_devolvido, "obs_conferencia": p.obs_conferencia,
        "conferido_em": p.conferido_em, "conferido_por": p.conferido_por.nome if p.conferido_por else None,
        "pendencias": pendencias(p), "sapc": sapc,
    }


def _perfil_base(p: m.ProgramacaoInternacao) -> str:
    s = norm(p.perfil)
    return "Pediátrico" if s.startswith("PED") else "Adulto"


def _atualizar(db: Session) -> None:
    """Quem passou da janela de 3 dias sem internação vira 'não internou' (ou 'sem e-SUS')."""
    limite = date.today() - timedelta(days=JANELA_DEPOIS)
    vencidos = db.scalars(select(m.ProgramacaoInternacao.id).where(
        m.ProgramacaoInternacao.desfecho_auto == D.AGUARDANDO.value, m.ProgramacaoInternacao.data_programada < limite).limit(1)).first()
    if vencidos:
        conferir(db)
        db.commit()


def _consulta(db: Session, de: date, ate: date, tipo: str | None = None):
    _atualizar(db)
    q = (select(m.ProgramacaoInternacao).options(selectinload(m.ProgramacaoInternacao.conferido_por))
         .where(m.ProgramacaoInternacao.data_programada.between(de, ate))
         .order_by(m.ProgramacaoInternacao.data_programada, m.ProgramacaoInternacao.clinica, m.ProgramacaoInternacao.nome))
    if tipo:
        q = q.where(m.ProgramacaoInternacao.tipo == tipo)
    return list(db.scalars(q))


@router.get("/meta")
def meta(_: m.Usuario = Depends(usuario_atual), db: Session = Depends(get_db)):
    ultimas = {}
    for t in ("programacao", "controle_eletivas", "internacoes"):
        i = db.scalars(select(m.Importacao).where(m.Importacao.tipo == t, m.Importacao.status == "concluida")
                       .order_by(m.Importacao.id.desc()).limit(1)).first()
        ultimas[t] = {"em": i.concluido_em, "inicio": i.periodo_inicio, "fim": i.periodo_fim, "arquivo": i.arquivo_nome} if i else None
    ult = db.scalars(select(m.ProgramacaoInternacao.data_programada).order_by(m.ProgramacaoInternacao.data_programada.desc()).limit(1)).first()
    return {"motivos": MOTIVOS_NAO_INTERNACAO, "desfechos": ROTULO_DESFECHO, "tipos": ROTULO_TIPO,
            "pendencias": ROTULO_PENDENCIA, "ultimas": ultimas, "ultima_data": ult}


@router.get("/dia")
def dia(data: date | None = None, tipo: str | None = None, u: m.Usuario = Depends(usuario_atual), db: Session = Depends(get_db)):
    d = data or date.today()
    todos = _consulta(db, d, d)
    itens = [p for p in todos if not tipo or p.tipo == tipo]
    st = status_fila(db, [p.fila_id for p in itens if p.fila_id])
    ident = ve_identificacao(u)
    outros = defaultdict(list)
    chaves = {p.prontuario_chave for p in itens if p.prontuario_chave}
    if chaves:
        for o in db.scalars(select(m.ProgramacaoInternacao).where(m.ProgramacaoInternacao.prontuario_chave.in_(chaves),
                                                                   m.ProgramacaoInternacao.data_programada != d)):
            outros[o.prontuario_chave].append(o.data_programada)
    out = []
    for p in itens:
        x = _out(p, ident, st.get(p.fila_id) if p.fila_id else None)
        x["outras_datas"] = sorted(outros.get(p.prontuario_chave, []))
        out.append(x)
    quant = Counter((_perfil_base(p), "Feminino" if norm(p.sexo).startswith("F") else "Masculino" if norm(p.sexo).startswith("M") else "Sem sexo")
                    for p in itens if not p.cancelada)
    de, ate = d.replace(day=1), fim_do_mes(d.year, d.month)
    dias = Counter(p.data_programada for p in _consulta(db, de, ate, tipo))
    return {
        "data": d, "itens": out,
        "por_tipo": dict(Counter(p.tipo for p in todos)),
        "quantitativo": [{"perfil": k[0], "sexo": k[1], "pacientes": v} for k, v in sorted(quant.items())],
        "desfechos": dict(Counter(p.desfecho for p in itens)),
        "dias": [{"data": k, "pacientes": v} for k, v in sorted(dias.items())],
    }


@router.get("/mes")
def mes(mes: str | None = None, tipo: str | None = None, _: m.Usuario = Depends(usuario_atual), db: Session = Depends(get_db)):
    de, ate = _mes(mes)
    ps = [p for p in _consulta(db, de, ate, tipo)]
    validos = [p for p in ps if not p.cancelada]
    fechados = [p for p in validos if p.desfecho in FECHADOS]
    efet = sum(1 for p in fechados if p.desfecho in EFETIVOS)

    def grupo(chave) -> list[dict]:
        g: dict[str, Counter] = defaultdict(Counter)
        for p in validos:
            g[chave(p) or "Sem informação"][p.desfecho] += 1
        linhas = []
        for k, c in g.items():
            fech = sum(c[x] for x in FECHADOS)
            linhas.append({"grupo": k, "programados": sum(c.values()), "internou": c[D.INTERNOU.value],
                           "leito_virtual": c[D.LEITO_VIRTUAL.value], "nao_internou": c[D.NAO_INTERNOU.value],
                           "efetivacao": round(100 * (c[D.INTERNOU.value] + c[D.LEITO_VIRTUAL.value]) / fech, 1) if fech else None})
        return sorted(linhas, key=lambda x: -x["programados"])

    por_dia = defaultdict(Counter)
    for p in validos:
        por_dia[p.data_programada][p.desfecho] += 1
    pend = Counter(x for p in ps for x in pendencias(p))
    internados = [p for p in validos if p.desfecho == D.INTERNOU.value and p.leito_programado and p.leito_real and not p.nao_necessita_leito]
    return {
        "inicio": de, "fim": ate, "programados": len(ps), "canceladas": len(ps) - len(validos),
        "pacientes": len({p.prontuario_chave for p in validos}),
        "desfechos": dict(Counter(p.desfecho for p in validos)),
        "efetivacao": round(100 * efet / len(fechados), 1) if fechados else None,
        "leito_igual": sum(1 for p in internados if p.leito_programado == p.leito_real), "leito_comparados": len(internados),
        "por_regulacao": grupo(lambda p: p.regulacao), "por_clinica": grupo(lambda p: p.clinica),
        "por_tipo": grupo(lambda p: ROTULO_TIPO.get(p.tipo, p.tipo)),
        "por_dia": [{"data": k, **{d: c[d] for d in ROTULO_DESFECHO}} for k, c in sorted(por_dia.items())],
        "motivos": [{"motivo": k, "pacientes": v} for k, v in Counter(p.motivo_nao_internacao for p in validos
                                                                         if p.desfecho == D.NAO_INTERNOU.value and p.motivo_nao_internacao).most_common()],
        "pendencias": dict(pend),
    }


@router.get("/conferir")
def a_conferir(mes: str | None = None, pendencia: str | None = None, u: m.Usuario = Depends(usuario_atual),
               db: Session = Depends(get_db)):
    de, ate = _mes(mes)
    ident = ve_identificacao(u)
    itens = []
    for p in _consulta(db, de, ate):
        pe = pendencias(p)
        if pe and (not pendencia or pendencia in pe):
            itens.append(_out(p, ident))
    return {"itens": itens, "total": len(itens)}


class Conferencia(BaseModel):
    desfecho_manual: str | None = None
    motivo_nao_internacao: str | None = Field(None, max_length=60)
    folha_devolvida: bool | None = None
    documento_devolvido: bool | None = None
    obs_conferencia: str | None = Field(None, max_length=500)


@router.put("/{pid}/conferencia")
def salvar_conferencia(pid: int, c: Conferencia, u: m.Usuario = Depends(conferente), db: Session = Depends(get_db)):
    p = db.get(m.ProgramacaoInternacao, pid)
    if not p:
        raise HTTPException(404, "Programação não encontrada.")
    if c.desfecho_manual and c.desfecho_manual not in FECHADOS:
        raise HTTPException(422, "Desfecho deve ser internou, leito virtual ou não internou.")
    if c.motivo_nao_internacao and c.motivo_nao_internacao not in MOTIVOS_NAO_INTERNACAO:
        raise HTTPException(422, "Motivo fora da lista.")
    antes = {k: getattr(p, k) for k in Conferencia.model_fields}
    for k, v in c.model_dump().items():
        setattr(p, k, v.strip() if isinstance(v, str) and v.strip() else (None if isinstance(v, str) else v))
    if p.desfecho != D.NAO_INTERNOU.value:
        p.motivo_nao_internacao = None
    p.conferido_em, p.conferido_por_id = datetime.now(), u.id
    db.add(m.Auditoria(usuario_id=u.id, acao="conferencia_programacao", entidade="programacao_internacao", entidade_id=str(p.id),
                       detalhes={"antes": {k: v for k, v in antes.items() if v is not None},
                                 "depois": {k: getattr(p, k) for k in Conferencia.model_fields if getattr(p, k) is not None}}))
    db.commit()
    db.refresh(p)
    return _out(p, ve_identificacao(u))


@router.post("/reconferir")
def reconferir(_: m.Usuario = Depends(conferente), db: Session = Depends(get_db)):
    c = conferir(db)
    db.commit()
    return dict(c)
