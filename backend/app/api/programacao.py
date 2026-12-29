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
from ..relogio import agora as agora_local, hoje as hoje_local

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
        ano, mm = (int(x) for x in (mes or hoje_local().strftime("%Y-%m")).split("-"))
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
    limite = hoje_local() - timedelta(days=JANELA_DEPOIS)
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
    d = data or hoje_local()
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
    ref_censo, censo = _censo(db)
    uso_leito = Counter(p.leito_programado for p in todos if p.leito_programado and not p.cancelada)
    out = []
    for p in itens:
        x = _out(p, ident, st.get(p.fila_id) if p.fila_id else None)
        x["outras_datas"] = sorted(outros.get(p.prontuario_chave, []))
        alertas = []
        if p.leito_programado and not p.cancelada:
            if uso_leito[p.leito_programado] > 1:
                alertas.append("leito_repetido")
            c = censo.get(p.leito_programado)
            if c and p.desfecho_auto == D.AGUARDANDO.value:
                st_c = norm(c["status"])
                if st_c.startswith("IMPED") or st_c.startswith("BLOQ"):
                    alertas.append("leito_impedido")
                elif st_c.startswith("OCUP"):
                    alertas.append("leito_ocupado")
        if p.fila_id and x["sapc"] and x["sapc"].get("classe") != "pronto" and p.desfecho_auto == D.AGUARDANDO.value:
            alertas.append("sapc_incompleto")
        x["alertas"] = alertas
        out.append(x)
    quant = Counter((_perfil_base(p), "Feminino" if norm(p.sexo).startswith("F") else "Masculino" if norm(p.sexo).startswith("M") else "Sem sexo")
                    for p in itens if not p.cancelada)
    de, ate = d.replace(day=1), fim_do_mes(d.year, d.month)
    dias = Counter(p.data_programada for p in _consulta(db, de, ate, tipo))
    return {
        "data": d, "itens": out, "censo_referencia": ref_censo,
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


REALIZADAS = {"Realizada", "Atrasada"}


def _cruzar_salas(db: Session, ps: list) -> tuple[dict[int, dict], tuple[date, date] | None]:
    """Procura a cirurgia de cada programação no relatório de Salas Cirúrgicas, pelo prontuário,
    da véspera da internação até 3 dias depois do mapa cirúrgico. Só vale dentro do período importado das salas."""
    from sqlalchemy import func
    lim = db.execute(select(func.min(m.Cirurgia.data), func.max(m.Cirurgia.data))).one()
    if not lim[0] or not ps:
        return {}, None
    de = min(p.data_programada for p in ps) - timedelta(days=1)
    ate = max((p.data_cirurgia or p.data_programada) for p in ps) + timedelta(days=JANELA_DEPOIS)
    por_pront: dict[str, list] = defaultdict(list)
    for c in db.execute(select(m.Cirurgia.data, m.Cirurgia.status, m.Cirurgia.prontuario, m.Cirurgia.justificativa_cancelamento)
                        .where(m.Cirurgia.data.between(de, ate), m.Cirurgia.prontuario.is_not(None))):
        k = "".join(ch for ch in c.prontuario if ch.isdigit()).lstrip("0")
        if k:
            por_pront[k].append(c)
    out = {}
    for p in ps:
        ini, fim = p.data_programada - timedelta(days=1), (p.data_cirurgia or p.data_programada) + timedelta(days=JANELA_DEPOIS)
        if fim < lim[0] or ini > lim[1] or not p.prontuario_chave:
            continue
        cs = [c for c in por_pront.get(p.prontuario_chave, []) if ini <= c.data <= fim]
        feitas = [c for c in cs if c.status in REALIZADAS]
        if feitas:
            out[p.id] = {"situacao": "realizada", "data": min(c.data for c in feitas)}
        elif any(c.status == "Cancelada" for c in cs):
            just = next((c.justificativa_cancelamento for c in cs if c.status == "Cancelada" and c.justificativa_cancelamento), None)
            out[p.id] = {"situacao": "cancelada", "justificativa": just}
        elif cs:
            out[p.id] = {"situacao": "agendada"}
        else:
            out[p.id] = {"situacao": "sem_registro"}
    return out, (lim[0], lim[1])


def _mediana(v: list[int]) -> float | None:
    if not v:
        return None
    v = sorted(v)
    n = len(v)
    return float(v[n // 2]) if n % 2 else (v[n // 2 - 1] + v[n // 2]) / 2


def _remarcadas(ps: list) -> set[int]:
    """Programações que voltaram a ser programadas em data posterior (até 30 dias) ou marcadas com o motivo cirurgia remarcada."""
    por = defaultdict(list)
    for p in ps:
        if p.prontuario_chave:
            por[p.prontuario_chave].append(p)
    out = {p.id for p in ps if p.motivo_nao_internacao == "Cirurgia remarcada"}
    for lista in por.values():
        lista.sort(key=lambda p: p.data_programada)
        for a, b in zip(lista, lista[1:]):
            if 0 < (b.data_programada - a.data_programada).days <= 30 and a.desfecho not in EFETIVOS:
                out.add(a.id)
    return out


def _resumo(ps: list, salas: dict, remarc: set) -> dict:
    validos = [p for p in ps if not p.cancelada]
    fechados = [p for p in validos if p.desfecho in FECHADOS]
    efet = [p for p in fechados if p.desfecho in EFETIVOS]
    virt = sum(1 for p in efet if p.desfecho == D.LEITO_VIRTUAL.value)
    comp = [p for p in validos if p.desfecho == D.INTERNOU.value and p.leito_programado and p.leito_real and not p.nao_necessita_leito]
    esperas = [(p.data_programada - p.data_insercao_fila).days for p in validos if p.data_insercao_fila and p.data_insercao_fila <= p.data_programada]
    cir = [salas[p.id]["situacao"] for p in efet if p.id in salas and p.tipo == m.ProgTipo.ELETIVA.value]
    return {
        "programados": len(ps), "canceladas": len(ps) - len(validos), "remarcadas": sum(1 for p in validos if p.id in remarc),
        "fechados": len(fechados), "efetivados": len(efet),
        "efetivacao": round(100 * len(efet) / len(fechados), 1) if fechados else None,
        "leito_virtual": virt, "pct_virtual": round(100 * virt / len(efet), 1) if efet else None,
        "nao_internou": len(fechados) - len(efet),
        "leito_diferente": sum(1 for p in comp if p.leito_programado != p.leito_real), "leito_comparados": len(comp),
        "espera_mediana": _mediana(esperas), "espera_n": len(esperas),
        "cirurgia_realizada": cir.count("realizada"), "cirurgia_comparados": len(cir),
        "pct_cirurgia": round(100 * cir.count("realizada") / len(cir), 1) if cir else None,
    }


@router.get("/indicadores")
def indicadores(de: str | None = None, ate: str | None = None, tipo: str | None = None,
                _: m.Usuario = Depends(usuario_atual), db: Session = Depends(get_db)):
    """Indicadores da programação num intervalo de meses (YYYY-MM a YYYY-MM), com a evolução mês a mês."""
    ini = _mes(de)[0] if de else _mes(None)[0].replace(month=1)
    fim = _mes(ate)[1] if ate else _mes(None)[1]
    if fim < ini:
        raise HTTPException(422, "O mês final deve ser depois do inicial.")
    ps = list(_consulta(db, ini, fim, tipo))
    salas, periodo_salas = _cruzar_salas(db, [p for p in ps if not p.cancelada])
    remarc = _remarcadas(ps)
    meses = defaultdict(list)
    for p in ps:
        meses[p.data_programada.strftime("%Y-%m")].append(p)

    def grupo(chave) -> list[dict]:
        g = defaultdict(list)
        for p in ps:
            g[chave(p) or "Sem informação"].append(p)
        return sorted(({"grupo": k, **_resumo(v, salas, remarc)} for k, v in g.items()), key=lambda x: -x["programados"])

    validos = [p for p in ps if not p.cancelada]
    efet_elet = [p for p in validos if p.desfecho in EFETIVOS and p.tipo == m.ProgTipo.ELETIVA.value and p.id in salas]
    just = Counter((salas[p.id].get("justificativa") or "Sem justificativa") for p in validos if salas.get(p.id, {}).get("situacao") == "cancelada")
    return {
        "inicio": ini, "fim": fim, **_resumo(ps, salas, remarc),
        "mensal": [{"mes": k, **_resumo(v, salas, remarc)} for k, v in sorted(meses.items())],
        "por_clinica": grupo(lambda p: p.clinica), "por_regulacao": grupo(lambda p: p.regulacao),
        "por_tipo": grupo(lambda p: ROTULO_TIPO.get(p.tipo, p.tipo)),
        "motivos": [{"motivo": k, "pacientes": v} for k, v in Counter(p.motivo_nao_internacao for p in validos
                                                                     if p.desfecho == D.NAO_INTERNOU.value and p.motivo_nao_internacao).most_common()],
        "sem_motivo": sum(1 for p in validos if p.desfecho == D.NAO_INTERNOU.value and not p.motivo_nao_internacao),
        "salas": {"periodo": periodo_salas, "situacao": dict(Counter(salas[p.id]["situacao"] for p in efet_elet)),
                  "cancelamentos": [{"justificativa": k, "pacientes": v} for k, v in just.most_common(10)]},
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
    p.conferido_em, p.conferido_por_id = agora_local(), u.id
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


# ------------------------------------------------------------------ fase 2b: cadastro, remarcação e cancelamento

CAMPOS = ["data_programada", "data_cirurgia", "tipo", "perfil", "regulacao", "prontuario", "nome", "idade", "sexo", "clinica",
          "medico", "procedimento", "posicao_fila", "data_insercao_fila", "provavel_alta", "leito_programado",
          "nao_necessita_leito", "observacao", "fila_id"]
PERFIS_PROG = ["ADULTO", "ADULTO FEMININA", "ADULTO MASCULINA", "PED", "PED FEMININA", "PED MASCULINA"]
REGULACOES = ["SISREG", "SER", "TRATAMENTO CLÍNICO", "EMERGÊNCIA", "SEM INFORMAÇÃO"]


class ProgSalvar(BaseModel):
    data_programada: date
    data_cirurgia: date | None = None
    tipo: str | None = None
    perfil: str | None = Field(None, max_length=30)
    regulacao: str | None = Field(None, max_length=30)
    prontuario: str | None = Field(None, max_length=20)
    nome: str | None = Field(None, max_length=200)
    idade: str | None = Field(None, max_length=20)
    sexo: str | None = Field(None, max_length=10)
    clinica: str | None = Field(None, max_length=80)
    medico: str | None = Field(None, max_length=120)
    procedimento: str | None = Field(None, max_length=300)
    posicao_fila: int | None = None
    data_insercao_fila: date | None = None
    provavel_alta: date | None = None
    leito_programado: str | None = Field(None, max_length=10)
    nao_necessita_leito: bool = False
    observacao: str | None = Field(None, max_length=500)
    fila_id: int | None = None


def _aplicar(db: Session, p: m.ProgramacaoInternacao, d: ProgSalvar) -> None:
    from ..importers.programacao import chave_prontuario, normalizar_leito, normalizar_regulacao, tipo_por_regulacao

    v = d.model_dump()
    f = db.get(m.FilaCirurgica, d.fila_id) if d.fila_id else None
    if d.fila_id and not f:
        raise HTTPException(422, "Solicitação da fila não encontrada.")
    if f:  # o que não foi preenchido vem da fila
        hoje = hoje_local()
        idade = (hoje.year - f.data_nascimento.year - ((hoje.month, hoje.day) < (f.data_nascimento.month, f.data_nascimento.day))) if f.data_nascimento else None
        padrao = dict(prontuario=f.prontuario, nome=f.nome, sexo=(f.sexo or "")[:1] or None, clinica=f.especialidade,
                      procedimento=f.procedimento, posicao_fila=f.ordem_fila, data_insercao_fila=f.data_entrada,
                      medico=f.medico_solicitante, regulacao=f.regulacao, idade=f"{idade} anos" if idade is not None else None)
        for k, val in padrao.items():
            if not v.get(k) and val:
                v[k] = val if not isinstance(val, str) else val[:{"nome": 200, "procedimento": 300, "clinica": 80, "medico": 120}.get(k, 30)]
    for k in ("perfil", "prontuario", "nome", "idade", "sexo", "clinica", "medico", "procedimento", "observacao", "leito_programado"):
        if isinstance(v.get(k), str):
            v[k] = v[k].strip() or None
    if not v.get("prontuario") and not v.get("nome"):
        raise HTTPException(422, "Informe o prontuário ou o nome do paciente.")
    v["regulacao"] = normalizar_regulacao(v.get("regulacao"))
    v["tipo"] = v.get("tipo") if v.get("tipo") in ROTULO_TIPO else tipo_por_regulacao(v["regulacao"])
    if v["nao_necessita_leito"]:
        v["leito_programado"] = None
    elif v.get("leito_programado"):
        lt = normalizar_leito(v["leito_programado"])
        if not lt:
            raise HTTPException(422, "Leito no formato enfermaria/leito, por exemplo 222/01.")
        v["leito_programado"] = lt
    for k in CAMPOS:
        setattr(p, k, v.get(k))
    p.prontuario_chave = chave_prontuario(p.prontuario)
    p.leito_texto = "***" if p.nao_necessita_leito else p.leito_programado


def _registrar(db: Session, u: m.Usuario, acao: str, p: m.ProgramacaoInternacao, detalhe: dict | None = None) -> None:
    db.add(m.Auditoria(usuario_id=u.id, acao=acao, entidade="programacao_internacao", entidade_id=str(p.id), detalhes=detalhe or {}))


def _repetido(db: Session, p: m.ProgramacaoInternacao) -> None:
    P = m.ProgramacaoInternacao
    if p.prontuario_chave:
        mesmo = P.prontuario_chave == p.prontuario_chave
    elif p.fila_id:
        mesmo = P.fila_id == p.fila_id
    else:
        return
    q = select(P.id).where(P.data_programada == p.data_programada, mesmo, P.cancelada.is_(False))
    if p.id:
        q = q.where(m.ProgramacaoInternacao.id != p.id)
    if db.scalars(q.limit(1)).first():
        raise HTTPException(409, "Este paciente já está programado nesse dia.")


@router.get("/opcoes")
def opcoes(_: m.Usuario = Depends(usuario_atual)):
    return {"perfis": PERFIS_PROG, "regulacoes": REGULACOES, "tipos": ROTULO_TIPO}


@router.get("/buscar-fila")
def buscar_fila(q: str = Query(..., min_length=3), u: m.Usuario = Depends(conferente), db: Session = Depends(get_db)):
    from .sapc import _fila_atual

    itens = sorted(_fila_atual(db, hoje_local(), busca=q), key=lambda f: (f.data_entrada or date.min))[:30]
    st = status_fila(db, [f.id for f in itens])
    return {"itens": [{"id": f.id, "nome": f.nome, "prontuario": f.prontuario, "cns": f.cns, "procedimento": f.procedimento,
                       "especialidade": f.especialidade, "data_entrada": f.data_entrada, "posicao": f.ordem_fila,
                       "regulacao": f.regulacao, "sapc": st.get(f.id)} for f in itens]}


@router.post("", status_code=201)
def criar(d: ProgSalvar, u: m.Usuario = Depends(conferente), db: Session = Depends(get_db)):
    p = m.ProgramacaoInternacao(origem="sistema")
    _aplicar(db, p, d)
    _repetido(db, p)
    db.add(p)
    db.flush()
    conferir(db)
    _registrar(db, u, "programacao_criada", p, {"data": str(p.data_programada)})
    db.commit()
    db.refresh(p)
    return _out(p, True)


@router.put("/{pid}")
def editar(pid: int, d: ProgSalvar, u: m.Usuario = Depends(conferente), db: Session = Depends(get_db)):
    p = db.get(m.ProgramacaoInternacao, pid)
    if not p:
        raise HTTPException(404, "Programação não encontrada.")
    antes = {k: str(getattr(p, k)) for k in CAMPOS if getattr(p, k) is not None}
    _aplicar(db, p, d)
    _repetido(db, p)
    p.origem = "sistema"  # editada no sistema: o reenvio da planilha não sobrescreve
    db.flush()
    conferir(db)
    _registrar(db, u, "programacao_editada", p, {"antes": antes})
    db.commit()
    db.refresh(p)
    return _out(p, True)


class Remarcar(BaseModel):
    nova_data: date
    motivo: str | None = Field(None, max_length=200)


@router.post("/{pid}/remarcar", status_code=201)
def remarcar(pid: int, d: Remarcar, u: m.Usuario = Depends(conferente), db: Session = Depends(get_db)):
    p = db.get(m.ProgramacaoInternacao, pid)
    if not p:
        raise HTTPException(404, "Programação não encontrada.")
    if d.nova_data == p.data_programada:
        raise HTTPException(422, "Escolha outra data.")
    novo = m.ProgramacaoInternacao(origem="sistema", observacao=f"Remarcado de {p.data_programada:%d/%m/%Y}" + (f": {d.motivo}" if d.motivo else ""))
    for k in CAMPOS:
        if k not in ("data_programada", "observacao"):
            setattr(novo, k, getattr(p, k))
    novo.data_programada, novo.prontuario_chave, novo.leito_texto = d.nova_data, p.prontuario_chave, p.leito_texto
    if p.data_cirurgia:
        novo.data_cirurgia = p.data_cirurgia + (d.nova_data - p.data_programada)
    _repetido(db, novo)
    if p.desfecho_auto not in EFETIVOS:
        p.desfecho_manual, p.motivo_nao_internacao = D.NAO_INTERNOU.value, "Cirurgia remarcada"
    p.obs_conferencia = ((p.obs_conferencia + " · ") if p.obs_conferencia else "") + f"Remarcado para {d.nova_data:%d/%m/%Y}"
    p.origem = "sistema"
    db.add(novo)
    db.flush()
    conferir(db)
    _registrar(db, u, "programacao_remarcada", p, {"de": str(p.data_programada), "para": str(d.nova_data), "nova_id": novo.id})
    db.commit()
    db.refresh(novo)
    return _out(novo, True)


class Cancelar(BaseModel):
    motivo: str = Field(..., min_length=3, max_length=200)
    desfazer: bool = False


@router.post("/{pid}/cancelar")
def cancelar(pid: int, d: Cancelar, u: m.Usuario = Depends(conferente), db: Session = Depends(get_db)):
    p = db.get(m.ProgramacaoInternacao, pid)
    if not p:
        raise HTTPException(404, "Programação não encontrada.")
    p.cancelada = not d.desfazer
    nota = ("Cancelamento desfeito: " if d.desfazer else "Cancelada: ") + d.motivo.strip()
    p.observacao = (((p.observacao or "") + " · ") if p.observacao else "") + nota
    p.observacao = p.observacao[-500:]
    p.origem = "sistema"
    _registrar(db, u, "programacao_cancelada" if p.cancelada else "programacao_reativada", p, {"motivo": d.motivo})
    db.commit()
    db.refresh(p)
    return _out(p, True)


@router.delete("/{pid}", status_code=204)
def excluir(pid: int, u: m.Usuario = Depends(conferente), db: Session = Depends(get_db)):
    p = db.get(m.ProgramacaoInternacao, pid)
    if not p:
        raise HTTPException(404, "Programação não encontrada.")
    if p.origem != "sistema" or p.conferido_em:
        raise HTTPException(409, "Só dá para excluir programação criada no sistema e ainda não conferida. Use Cancelar.")
    _registrar(db, u, "programacao_excluida", p, {"data": str(p.data_programada), "prontuario": p.prontuario})
    db.delete(p)
    db.commit()


@router.get("/leitos")
def leitos(_: m.Usuario = Depends(usuario_atual), db: Session = Depends(get_db)):
    """Situação dos leitos hospitalares no último censo (para escolher e checar o leito reservado)."""
    return {"referencia": _censo(db)[0], "leitos": [{"leito": k, **v} for k, v in sorted(_censo(db)[1].items())]}


def _censo(db: Session) -> tuple[datetime | None, dict[str, dict]]:
    imp = db.scalars(select(m.Importacao).where(m.Importacao.tipo == "leitos_hospitalar", m.Importacao.status == "concluida")
                     .order_by(m.Importacao.referencia.desc().nulls_last(), m.Importacao.id.desc()).limit(1)).first()
    if not imp:
        return None, {}
    out = {}
    for c, lt in db.execute(select(m.CensoLeito, m.Leito).join(m.Leito, m.Leito.id == m.CensoLeito.leito_id)
                            .where(m.CensoLeito.importacao_id == imp.id)):
        out[f"{lt.enfermaria_num}/{str(lt.leito).zfill(2)}"] = {"status": c.status, "setor": lt.setor,
                                                               "motivo": c.motivo_impedimento}
    return imp.referencia, out
