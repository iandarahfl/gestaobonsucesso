"""Tela Gestão de Leitos: mapa atual, censo, impedimentos, emergência, saídas e movimentações."""

from collections import Counter, defaultdict
from datetime import date, datetime, timedelta

from fastapi import APIRouter, Depends, HTTPException, Query
from sqlalchemy import func, select
from sqlalchemy.orm import Session, selectinload

from .. import models as m
from ..db import get_db
from ..deps import mascarar_nome, usuario_atual, ve_identificacao
from .util import mediana, pagina

router = APIRouter(prefix="/api/leitos", tags=["gestão de leitos"])

META_OCUPACAO = (80, 85)
OCUPADOS = {"OCUPADO"}


def _ultima_importacao(db: Session, tipo: str, ate: date | None = None) -> m.Importacao | None:
    q = select(m.Importacao).where(m.Importacao.tipo == tipo, m.Importacao.status == "concluida")
    if ate:
        q = q.where(m.Importacao.referencia < datetime.combine(ate + timedelta(days=1), datetime.min.time()))
    return db.scalar(q.order_by(m.Importacao.referencia.desc(), m.Importacao.id.desc()).limit(1))


def _censo(db: Session, imp: m.Importacao) -> list[m.CensoLeito]:
    return list(db.scalars(select(m.CensoLeito).where(m.CensoLeito.importacao_id == imp.id)
                           .options(selectinload(m.CensoLeito.leito))))


def _indicadores(censo: list[m.CensoLeito]) -> dict:
    reais = [c for c in censo if not c.leito.virtual]
    st = Counter(c.status for c in reais)
    instalados = len(reais)
    impedidos = st.get("IMPEDIDO", 0)
    operacionais = instalados - impedidos
    ocupados = sum(v for k, v in st.items() if k in OCUPADOS)
    return {
        "instalados": instalados,
        "operacionais": operacionais,
        "ocupados": ocupados,
        "livres": st.get("LIVRE", 0),
        "impedidos": impedidos,
        "reservados": st.get("RESERVADO", 0),
        "outros_status": {k: v for k, v in st.items() if k not in {"OCUPADO", "LIVRE", "IMPEDIDO", "RESERVADO"}},
        "taxa_ocupacao": round(100 * ocupados / operacionais, 1) if operacionais else None,
        "virtuais_ocupados": sum(1 for c in censo if c.leito.virtual and c.status in OCUPADOS),
    }


def _filtrar(censo, predio, andar, setor):
    if predio is not None:
        censo = [c for c in censo if c.leito.predio == predio]
    if andar is not None:
        censo = [c for c in censo if c.leito.andar == andar]
    if setor:
        censo = [c for c in censo if c.leito.setor in setor]
    return censo


@router.get("/opcoes")
def opcoes(_: m.Usuario = Depends(usuario_atual), db: Session = Depends(get_db)):
    L = m.Leito
    linhas = db.execute(select(L.tipo, L.predio, L.andar, L.setor).distinct()).all()
    andares = sorted({(p, a) for t, p, a, _ in linhas if t == "hospitalar" and p is not None})
    return {
        "andares": [{"predio": p, "andar": a, "rotulo": f"Prédio {p} · {a}º andar" if a else f"Prédio {p} · térreo"}
                    for p, a in andares],
        "setores_hospitalar": sorted({s for t, _, _, s in linhas if t == "hospitalar" and s}),
        "setores_emergencia": sorted({s for t, _, _, s in linhas if t == "emergencia" and s}),
    }


@router.get("/mapa")
def mapa(
    tipo: str = Query("hospitalar", pattern="^(hospitalar|emergencia)$"),
    data_censo: date | None = None,
    predio: int | None = None,
    andar: int | None = None,
    setor: list[str] = Query(default=[]),
    u: m.Usuario = Depends(usuario_atual),
    db: Session = Depends(get_db),
):
    imp = _ultima_importacao(db, f"leitos_{tipo}", data_censo)
    if not imp:
        return {"referencia": None, "indicadores": None, "leitos": [], "por_setor": [], "impedimentos": {},
                "situacoes": {}}
    censo = _filtrar(_censo(db, imp), predio, andar, setor)
    ident = ve_identificacao(u)
    agora = imp.referencia or imp.iniciado_em
    leitos = []
    for c in sorted(censo, key=lambda c: (c.leito.enfermaria_num, int(c.leito.leito) if c.leito.leito.isdigit() else 0)):
        dias = (agora - c.data_internacao).days if c.data_internacao else None
        leitos.append({
            "id": c.leito.id, "codigo": c.leito.codigo, "enfermaria": c.leito.enfermaria_num, "leito": c.leito.leito,
            "setor": c.leito.setor, "predio": c.leito.predio, "andar": c.leito.andar, "virtual": c.leito.virtual,
            "status": c.status,
            "paciente": (c.paciente if ident else mascarar_nome(c.paciente)) if c.paciente else None,
            "prontuario": c.prontuario if ident else None, "sexo": c.sexo, "cid": c.cid,
            "internado_desde": c.data_internacao, "no_leito_desde": c.data_internacao_leito, "dias_internado": dias,
            "motivo_impedimento": c.motivo_impedimento, "impedido_desde": c.data_impedimento,
            "reserva_paciente": (c.reserva_paciente if ident else mascarar_nome(c.reserva_paciente)) if c.reserva_paciente else None,
            "reserva_previsao": c.reserva_previsao, "situacao": c.situacao_permanencia,
            "modo_ventilatorio": c.modo_ventilatorio, "longa_permanencia": c.longa_permanencia or (dias or 0) > 30,
        })
    por_setor = defaultdict(Counter)
    for c in censo:
        por_setor[(c.leito.enfermaria_num, c.leito.setor)][c.status] += 1
    dias_int = [x["dias_internado"] for x in leitos if x["dias_internado"] is not None and x["status"] in OCUPADOS]
    return {
        "referencia": imp.referencia,
        "importacao_id": imp.id,
        "indicadores": {**_indicadores(censo),
                        "media_dias_internados": round(sum(dias_int) / len(dias_int), 1) if dias_int else None,
                        "mediana_dias_internados": mediana(dias_int),
                        "acima_30_dias": sum(1 for d in dias_int if d > 30),
                        "meta_ocupacao": META_OCUPACAO},
        "leitos": leitos,
        "por_setor": [{"enfermaria": e, "setor": s, **dict(c), "total": sum(c.values())}
                      for (e, s), c in sorted(por_setor.items())],
        "impedimentos": dict(Counter(c.motivo_impedimento or "Sem motivo informado" for c in censo if c.status == "IMPEDIDO").most_common()),
        "situacoes": dict(Counter(c.situacao_permanencia for c in censo if c.situacao_permanencia).most_common()),
    }


@router.get("/serie")
def serie(
    inicio: date,
    fim: date,
    predio: int | None = None,
    andar: int | None = None,
    setor: list[str] = Query(default=[]),
    _: m.Usuario = Depends(usuario_atual),
    db: Session = Depends(get_db),
):
    """Série diária a partir das importações da Relação de Leitos (uma por dia: a primeira do dia)."""
    return _serie(db, inicio, fim, predio, andar, setor)


def _serie(db: Session, inicio: date, fim: date, predio=None, andar=None, setor=None) -> dict:
    imps = db.scalars(
        select(m.Importacao).where(
            m.Importacao.tipo == "leitos_hospitalar", m.Importacao.status == "concluida",
            m.Importacao.referencia >= datetime.combine(inicio, datetime.min.time()),
            m.Importacao.referencia < datetime.combine(fim + timedelta(days=1), datetime.min.time()),
        ).order_by(m.Importacao.referencia)
    ).all()
    por_dia: dict[date, m.Importacao] = {}
    for i in imps:
        por_dia.setdefault(i.referencia.date(), i)
    pontos = [{"data": d, "referencia": i.referencia, **_indicadores(_filtrar(_censo(db, i), predio, andar, setor))}
              for d, i in sorted(por_dia.items())]
    ops = [p["operacionais"] for p in pontos]
    ocs = [p["ocupados"] for p in pontos]
    return {
        "pontos": pontos,
        "media_operacionais": round(sum(ops) / len(ops), 1) if ops else None,
        "media_ocupados": round(sum(ocs) / len(ocs), 1) if ocs else None,
        "taxa_ocupacao_media": round(100 * sum(ocs) / sum(ops), 1) if ops and sum(ops) else None,
    }


@router.get("/saidas")
def saidas(
    inicio: date,
    fim: date,
    incluir_emergencia: bool = False,
    especialidade: list[str] = Query(default=[]),
    pagina_n: int = Query(1, alias="pagina", ge=1),
    por_pagina: int = Query(25, ge=5, le=200),
    u: m.Usuario = Depends(usuario_atual),
    db: Session = Depends(get_db),
):
    """Saídas hospitalares (e-SUS Report): altas, óbitos, transferências e evasões no período."""
    I = m.Internacao
    q = select(I).where(I.data_alta >= inicio, I.data_alta <= fim)
    if not incluir_emergencia:
        q = q.where(I.emergencia.is_(False))
    if especialidade:
        q = q.where(I.especialidade.in_(especialidade))
    regs = list(db.scalars(q))
    reais = [r for r in regs if not r.leito_virtual]
    horas = [r.tempo_internacao_horas for r in reais if r.tempo_internacao_horas is not None]
    obitos = sum(1 for r in reais if r.grupo_alta == "obito")
    serie_media = _serie(db, inicio, fim)["media_operacionais"]
    ident = ve_identificacao(u)
    lista = sorted(regs, key=lambda r: r.data_alta, reverse=True)
    q_ent = select(func.count()).select_from(I).where(I.data_internacao >= inicio, I.data_internacao <= fim)
    if not incluir_emergencia:
        q_ent = q_ent.where(I.emergencia.is_(False))
    return {
        "saidas": len(reais),
        "saidas_leitos_virtuais": len(regs) - len(reais),
        "internacoes_no_periodo": db.scalar(q_ent),
        "por_tipo": dict(Counter(r.grupo_alta or "outros" for r in reais).most_common()),
        "tipos_alta": dict(Counter(r.tipo_alta or "Não informado" for r in reais).most_common()),
        "obitos": obitos,
        "taxa_obito": round(100 * obitos / len(reais), 2) if reais else None,
        "tmp_dias": round(sum(horas) / len(horas) / 24, 1) if horas else None,
        "giro": round(len(reais) / serie_media, 2) if serie_media else None,
        "por_especialidade": sorted(
            [{"especialidade": e, "saidas": n,
              "obitos": sum(1 for r in reais if r.especialidade == e and r.grupo_alta == "obito")}
             for e, n in Counter(r.especialidade or "Não informada" for r in reais).items()],
            key=lambda x: -x["saidas"]),
        "lista": pagina([
            {"registro": r.registro, "paciente": r.paciente if ident else mascarar_nome(r.paciente),
             "prontuario": r.prontuario if ident else None, "especialidade": r.especialidade, "unidade": r.unidade,
             "leito": r.leito_codigo, "data_internacao": r.data_internacao, "data_alta": r.data_alta,
             "tipo_alta": r.tipo_alta, "dias": round(r.tempo_internacao_horas / 24, 1) if r.tempo_internacao_horas else None,
             "virtual": r.leito_virtual, "emergencia": r.emergencia}
            for r in lista], pagina_n, por_pagina),
    }


@router.get("/movimentacoes")
def movimentacoes(
    inicio: date,
    fim: date,
    somente_transferencias: bool = False,
    pagina_n: int = Query(1, alias="pagina", ge=1),
    por_pagina: int = Query(25, ge=5, le=200),
    u: m.Usuario = Depends(usuario_atual),
    db: Session = Depends(get_db),
):
    P = m.PassagemLeito
    ini = datetime.combine(inicio, datetime.min.time())
    fi = datetime.combine(fim + timedelta(days=1), datetime.min.time())
    q = select(P).where(P.entrada < fi, (P.saida.is_(None)) | (P.saida >= ini))
    if somente_transferencias:
        q = q.where(P.transferencia_interna.is_(True))
    regs = list(db.scalars(q.order_by(P.entrada.desc())))
    entradas = [r for r in regs if ini <= r.entrada < fi]
    ident = ve_identificacao(u)
    return {
        "passagens": len(regs),
        "entradas_no_periodo": len(entradas),
        "transferencias_internas": sum(1 for r in entradas if r.transferencia_interna),
        "pacientes": len({r.cns or r.paciente for r in regs}),
        "entradas_por_grupo": dict(Counter(r.grupo or "Não informado" for r in entradas).most_common()),
        "lista": pagina([
            {"paciente": r.paciente if ident else mascarar_nome(r.paciente), "grupo": r.grupo,
             "tipo_clinico": r.tipo_clinico, "leito": f"{r.enfermaria_num}.{r.leito.zfill(2)}",
             "entrada": r.entrada, "saida": r.saida, "transferencia_interna": r.transferencia_interna,
             "horas": round((r.saida - r.entrada).total_seconds() / 3600, 1) if r.saida else None}
            for r in regs], pagina_n, por_pagina),
    }


@router.get("/leito/{leito_id}")
def historico_leito(leito_id: int, u: m.Usuario = Depends(usuario_atual), db: Session = Depends(get_db)):
    leito = db.get(m.Leito, leito_id)
    if not leito:
        raise HTTPException(404, "Leito não encontrado.")
    ident = ve_identificacao(u)
    passagens = db.scalars(select(m.PassagemLeito).where(
        m.PassagemLeito.enfermaria_num == leito.enfermaria_num, m.PassagemLeito.leito == leito.leito)
        .order_by(m.PassagemLeito.entrada.desc()).limit(30)).all()
    return {"codigo": leito.codigo, "setor": leito.setor, "tipo": leito.tipo,
            "passagens": [{"paciente": p.paciente if ident else mascarar_nome(p.paciente), "entrada": p.entrada,
                           "saida": p.saida, "transferencia_interna": p.transferencia_interna} for p in passagens]}
