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
from ..relogio import agora as agora_local, hoje as hoje_local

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


def _agregados(db: Session, imps: list[m.Importacao], predio=None, andar=None, setor=None) -> dict[int, dict]:
    """Indicadores de vários censos numa só consulta (contagem por censo e status)."""
    if not imps:
        return {}
    C, L = m.CensoLeito, m.Leito
    q = (select(C.importacao_id, C.status, L.virtual, func.count())
         .join(L, L.id == C.leito_id).where(C.importacao_id.in_([i.id for i in imps])))
    if predio is not None:
        q = q.where(L.predio == predio)
    if andar is not None:
        q = q.where(L.andar == andar)
    if setor:
        q = q.where(L.setor.in_(setor))
    cont: dict[int, Counter] = defaultdict(Counter)
    virt: Counter = Counter()
    for imp_id, st, virtual, n in db.execute(q.group_by(C.importacao_id, C.status, L.virtual)):
        if virtual:
            if st in OCUPADOS:
                virt[imp_id] += n
        else:
            cont[imp_id][st] += n
    res = {}
    for i in imps:
        st = cont.get(i.id, Counter())
        instalados = sum(st.values())
        impedidos = st.get("IMPEDIDO", 0)
        operacionais = instalados - impedidos
        ocupados = sum(v for k, v in st.items() if k in OCUPADOS)
        res[i.id] = {
            "instalados": instalados, "operacionais": operacionais, "ocupados": ocupados,
            "livres": st.get("LIVRE", 0), "impedidos": impedidos, "reservados": st.get("RESERVADO", 0),
            "outros_status": {k: v for k, v in st.items() if k not in {"OCUPADO", "LIVRE", "IMPEDIDO", "RESERVADO"}},
            "taxa_ocupacao": round(100 * ocupados / operacionais, 1) if operacionais else None,
            "virtuais_ocupados": virt.get(i.id, 0),
        }
    return res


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
    ag = _agregados(db, list(por_dia.values()), predio, andar, setor)
    pontos = [{"data": d, "referencia": i.referencia, **ag[i.id]} for d, i in sorted(por_dia.items())]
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


# ---------------------------------------------------------------------------
# Visão geral, quadro BMH, vínculo com a fila e registros detalhados
# ---------------------------------------------------------------------------

def _imps_diarias(db: Session, inicio: date, fim: date, tipo: str = "leitos_hospitalar") -> list[tuple[date, m.Importacao]]:
    """Um censo por dia (o primeiro importado no dia) entre início e fim."""
    imps = db.scalars(
        select(m.Importacao).where(
            m.Importacao.tipo == tipo, m.Importacao.status == "concluida",
            m.Importacao.referencia >= datetime.combine(inicio, datetime.min.time()),
            m.Importacao.referencia < datetime.combine(fim + timedelta(days=1), datetime.min.time()),
        ).order_by(m.Importacao.referencia, m.Importacao.id)
    ).all()
    por_dia: dict[date, m.Importacao] = {}
    for i in imps:
        por_dia.setdefault(i.referencia.date(), i)
    return sorted(por_dia.items())


def _var(atual, anterior):
    if atual is None or not anterior:
        return None
    return round(100 * (atual - anterior) / anterior, 1)


def _internacoes(db: Session, campo, inicio: date, fim: date) -> list[m.Internacao]:
    I = m.Internacao
    return list(db.scalars(select(I).where(campo >= inicio, campo <= fim, I.emergencia.is_(False))))


def _fluxo(db: Session, inicio: date, fim: date, predio=None, andar=None, setor=None) -> dict:
    """Entradas, saídas e indicadores de produção hospitalar num período."""
    I = m.Internacao
    entradas = [r for r in _internacoes(db, I.data_internacao, inicio, fim) if not r.leito_virtual]
    saidas = [r for r in _internacoes(db, I.data_alta, inicio, fim) if not r.leito_virtual]
    diarias = _imps_diarias(db, inicio, fim)
    ag = _agregados(db, [i for _, i in diarias], predio, andar, setor)
    dias = [{"data": d, **ag[i.id]} for d, i in diarias]
    pac_dia = sum(p["ocupados"] for p in dias)
    leito_dia_op = sum(p["operacionais"] for p in dias)
    media_op = leito_dia_op / len(dias) if dias else None
    obitos = sum(1 for r in saidas if r.grupo_alta == "obito")
    horas = [r.tempo_internacao_horas for r in saidas if r.tempo_internacao_horas is not None]
    # Paciente-dia ÷ saídas só vale com censo em quase todos os dias do período;
    # senão, usa a média do tempo de internação das saídas (e-SUS).
    cobertura = len(dias) / ((fim - inicio).days + 1)
    if saidas and pac_dia and cobertura >= 0.9:
        tmp, tmp_fonte = pac_dia / len(saidas), "censo"
    else:
        tmp, tmp_fonte = (sum(horas) / len(horas) / 24, "esus") if horas else (None, None)
    return {
        "tmp_fonte": tmp_fonte,
        "cobertura_censo": round(100 * cobertura, 1),
        "dias": dias,
        "entradas": len(entradas),
        "saidas": len(saidas),
        "obitos": obitos,
        "taxa_obito": round(100 * obitos / len(saidas), 2) if saidas else None,
        "tmp_dias": round(tmp, 1) if tmp is not None else None,
        "giro": round(len(saidas) / media_op, 2) if media_op else None,
        "pacientes_dia": pac_dia,
        "leito_dia_operacional": leito_dia_op,
        "taxa_ocupacao": round(100 * pac_dia / leito_dia_op, 1) if leito_dia_op else None,
        "_entradas": entradas,
        "_saidas": saidas,
    }


def _enfs_filtradas(db: Session, predio=None, andar=None, setor=None) -> set[str] | None:
    if predio is None and andar is None and not setor:
        return None
    q = select(m.Leito.enfermaria_num).where(m.Leito.tipo == "hospitalar")
    if predio is not None:
        q = q.where(m.Leito.predio == predio)
    if andar is not None:
        q = q.where(m.Leito.andar == andar)
    if setor:
        q = q.where(m.Leito.setor.in_(setor))
    return set(db.scalars(q))


def _episodios(db: Session, inicio: date, fim: date, predio=None, andar=None, setor=None) -> list[m.ImpedimentoLeito]:
    """Bloqueios do histórico de impedimentos que estiveram ativos em algum dia do período."""
    E = m.ImpedimentoLeito
    regs = list(db.scalars(select(E).where(E.data_impedimento <= fim, (E.data_liberacao.is_(None)) | (E.data_liberacao >= inicio))))
    enfs = _enfs_filtradas(db, predio, andar, setor)
    return [e for e in regs if enfs is None or e.enfermaria_num in enfs]


def _dias_bloqueado(e: m.ImpedimentoLeito, inicio: date, fim: date) -> int:
    """Dias do período com o leito bloqueado (inclui o dia do início e exclui o da liberação)."""
    a = max(e.data_impedimento, inicio)
    b = min((e.data_liberacao - timedelta(days=1)) if e.data_liberacao else fim, fim)
    return max(0, (b - a).days + 1)


def _impedimentos_periodo(db, inicio, fim, predio, andar, setor, imps) -> dict:
    """Leitos impedidos por motivo: pelos censos do período; sem censo, pelo histórico de impedimentos.

    O censo é a fonte principal porque o histórico do SMSRio guarda bloqueios antigos que nunca
    receberam liberação (ver a conciliação).
    """
    if imps:
        C, L = m.CensoLeito, m.Leito
        q = (select(C.motivo_impedimento, func.count()).join(L, L.id == C.leito_id)
             .where(C.importacao_id.in_([i.id for i in imps]), C.status == "IMPEDIDO", L.virtual.is_(False)))
        if predio is not None:
            q = q.where(L.predio == predio)
        if andar is not None:
            q = q.where(L.andar == andar)
        if setor:
            q = q.where(L.setor.in_(setor))
        c = Counter({(k or "Sem motivo informado"): v for k, v in db.execute(q.group_by(C.motivo_impedimento))})
        return {"fonte": "censo", "motivos": [{"motivo": k, "media": round(v / len(imps), 1), "leito_dia": v} for k, v in c.most_common()]}
    n = (fim - inicio).days + 1
    eps = _episodios(db, inicio, fim, predio, andar, setor)
    c = Counter()
    for e in eps:
        c[e.motivo or "Sem motivo informado"] += _dias_bloqueado(e, inicio, fim)
    return {"fonte": "historico" if eps else None,
            "motivos": [{"motivo": k, "media": round(v / n, 1), "leito_dia": v} for k, v in c.most_common() if v]}


@router.get("/visao")
def visao(
    inicio: date,
    fim: date,
    predio: int | None = None,
    andar: int | None = None,
    setor: list[str] = Query(default=[]),
    _: m.Usuario = Depends(usuario_atual),
    db: Session = Depends(get_db),
):
    """Visão geral: censo mais recente do período, médias, evolução diária e produção com comparação."""
    imp = _ultima_importacao(db, "leitos_hospitalar", fim)
    atual = _indicadores(_filtrar(_censo(db, imp), predio, andar, setor)) if imp else None
    f = _fluxo(db, inicio, fim, predio, andar, setor)
    n = (fim - inicio).days + 1
    ant = _fluxo(db, inicio - timedelta(days=n), inicio - timedelta(days=1), predio, andar, setor)
    dias = f.pop("dias")
    ant.pop("dias")
    ant.pop("tmp_fonte"), ant.pop("cobertura_censo")
    entradas, saidas = f.pop("_entradas"), f.pop("_saidas")
    ant.pop("_entradas"), ant.pop("_saidas")

    def media(k):
        return round(sum(p[k] for p in dias) / len(dias), 1) if dias else None

    impedimentos = _impedimentos_periodo(db, inicio, fim, predio, andar, setor, [i for _, i in _imps_diarias(db, inicio, fim)])
    I = m.Internacao
    internados = list(db.scalars(select(I).where(
        I.data_internacao <= fim, (I.data_alta.is_(None)) | (I.data_alta > fim), I.emergencia.is_(False),
        I.leito_virtual.is_(False))))

    def por_esp(regs, cond=lambda r: True):
        return [{"especialidade": e, "valor": v} for e, v in
                Counter(r.especialidade or "Não informada" for r in regs if cond(r)).most_common()]

    tmp_esp = defaultdict(list)
    for r in saidas:
        if r.tempo_internacao_horas is not None:
            tmp_esp[r.especialidade or "Não informada"].append(r.tempo_internacao_horas / 24)
    fluxo_dia = {inicio + timedelta(days=i): {"entradas": 0, "saidas": 0} for i in range(n)}
    for r in entradas:
        fluxo_dia[r.data_internacao]["entradas"] += 1
    for r in saidas:
        fluxo_dia[r.data_alta]["saidas"] += 1
    return {
        "referencia": imp.referencia if imp else None,
        "fluxo_diario": [{"data": d, **v} for d, v in sorted(fluxo_dia.items())] if n <= 62 else [],
        "atual": {**atual, "meta_ocupacao": META_OCUPACAO} if atual else None,
        "medias": {k: media(k) for k in ("instalados", "impedidos", "operacionais", "ocupados", "livres", "reservados")},
        "dias_com_censo": len(dias),
        "dias_periodo": n,
        "pontos": [{k: p[k] for k in ("data", "instalados", "operacionais", "ocupados", "livres", "impedidos",
                                      "reservados", "taxa_ocupacao")} for p in dias],
        **f,
        "variacoes": {
            "entradas": _var(f["entradas"], ant["entradas"]),
            "saidas": _var(f["saidas"], ant["saidas"]),
            "tmp_dias": _var(f["tmp_dias"], ant["tmp_dias"]),
            "giro": _var(f["giro"], ant["giro"]),
            "taxa_obito_pp": round(f["taxa_obito"] - ant["taxa_obito"], 2)
            if f["taxa_obito"] is not None and ant["taxa_obito"] is not None else None,
        },
        "saidas_por_tipo": dict(Counter(r.grupo_alta or "outros" for r in saidas).most_common()),
        "impedimentos": impedimentos["motivos"],
        "impedimentos_fonte": impedimentos["fonte"],
        "por_especialidade": {
            "internados": por_esp(internados),
            "entradas": por_esp(entradas),
            "saidas": por_esp(saidas),
            "obitos": por_esp(saidas, lambda r: r.grupo_alta == "obito"),
            "tmp": sorted([{"especialidade": e, "valor": round(sum(v) / len(v), 1)} for e, v in tmp_esp.items()],
                          key=lambda x: -x["valor"]),
        },
    }


@router.get("/bmh")
def bmh(
    inicio: date,
    fim: date,
    predio: int | None = None,
    andar: int | None = None,
    setor: list[str] = Query(default=[]),
    _: m.Usuario = Depends(usuario_atual),
    db: Session = Depends(get_db),
):
    """Quadro do Boletim de Movimentação Hospitalar (BMH) com memória de cálculo dos indicadores."""
    f = _fluxo(db, inicio, fim, predio, andar, setor)
    mensal = (fim - inicio).days > 31
    chave = (lambda d: d.strftime("%Y-%m")) if mensal else (lambda d: d.isoformat())
    colunas: list[str] = []
    d = inicio
    while d <= fim:
        k = chave(d)
        if k not in colunas:
            colunas.append(k)
        d += timedelta(days=1)
    linhas = {k: defaultdict(int) for k in ("entradas", "altas", "altas_outros", "obitos", "transferencias", "pacientes_dia",
                                           "leito_dia_operacional", "leito_dia_instalado", "impedidos", "censos")}
    for r in f["_entradas"]:
        linhas["entradas"][chave(r.data_internacao)] += 1
    for r in f["_saidas"]:
        g = r.grupo_alta or "outros"
        alvo = {"alta": "altas", "obito": "obitos", "transferencia": "transferencias"}.get(g, "altas_outros")
        linhas[alvo][chave(r.data_alta)] += 1
    for p in f["dias"]:
        k = chave(p["data"])
        linhas["pacientes_dia"][k] += p["ocupados"]
        linhas["leito_dia_operacional"][k] += p["operacionais"]
        linhas["leito_dia_instalado"][k] += p["instalados"]
        linhas["impedidos"][k] += p["impedidos"]
        linhas["censos"][k] += 1
    tabela = [{"chave": k, "valores": {c: v.get(c, 0) for c in colunas}, "total": sum(v.values())} for k, v in linhas.items()]
    nd = len(f["dias"])
    s, pd, ldo = f["saidas"], f["pacientes_dia"], f["leito_dia_operacional"]
    ldi = sum(p["instalados"] for p in f["dias"])

    def br(v, dec=0):
        return f"{v:,.{dec}f}".replace(",", "X").replace(".", ",").replace("X", ".")

    def ind(nome, valor, num_, den, formula, unidade=""):
        return {"indicador": nome, "valor": valor, "numerador": num_, "denominador": den, "formula": formula, "unidade": unidade}

    instalados = f["dias"][-1]["instalados"] if nd else None
    indicadores = [
        ind("Entradas (internações)", f["entradas"], None, None, "Internações do e-SUS iniciadas no período, sem emergência e sem leitos virtuais"),
        ind("Saídas hospitalares", s, None, None, "Altas + óbitos + transferências externas + outras saídas"),
        ind("Óbitos", f["obitos"], None, None, "Saídas com tipo de alta óbito"),
        ind("Pacientes-dia", pd, None, None, "Soma dos leitos ocupados em cada censo diário"),
        ind("Leitos instalados", instalados, None, None, "Leitos do último censo, sem leitos virtuais"),
        ind("Leito-dia instalado", ldi, f"{br(instalados or 0)} leitos", f"{nd} censo(s)", "Leitos instalados × dias com censo"),
        ind("Leitos operacionais (média)", round(ldo / nd, 1) if nd else None, f"{br(ldo)} leito-dia", f"{nd} censo(s)", "Leito-dia operacional ÷ dias com censo"),
        ind("Taxa de ocupação", round(100 * pd / ldo, 2) if ldo else None, f"{br(pd)} paciente-dia", f"{br(ldo)} leito-dia operacional", "Paciente-dia ÷ leito-dia operacional × 100", "%"),
        ind("Média de pacientes/dia", round(pd / nd, 1) if nd else None, f"{br(pd)} paciente-dia", f"{nd} censo(s)", "Paciente-dia ÷ dias com censo"),
        ind("Tempo médio de permanência", f["tmp_dias"], f"{br(pd)} paciente-dia", f"{br(s)} saídas", "Paciente-dia ÷ saídas", "dias")
        if f["tmp_fonte"] == "censo" else
        ind("Tempo médio de permanência", f["tmp_dias"], "tempo de internação das saídas", f"{br(s)} saídas",
            "Média do tempo de internação das saídas (e-SUS), usada porque faltam censos diários no período", "dias"),
        ind("Taxa de mortalidade", f["taxa_obito"], f"{br(f['obitos'])} óbito(s)", f"{br(s)} saídas", "Óbitos ÷ saídas × 100", "%"),
        ind("Giro de leitos", f["giro"], f"{br(s)} saídas", f"{br(ldo / nd if nd else 0, 1)} leitos operacionais", "Saídas ÷ média de leitos operacionais"),
        ind("Intervalo de substituição", round((ldo - pd) / s, 2) if s and ldo else None, f"{br(ldo - pd)} leito-dia ocioso", f"{br(s)} saídas",
            "(Leito-dia operacional − paciente-dia) ÷ saídas", "dias"),
    ]
    return {"mensal": mensal, "colunas": colunas, "linhas": tabela, "indicadores": indicadores,
            "dias_com_censo": nd, "dias_periodo": (fim - inicio).days + 1}


@router.get("/fila")
def vinculo_fila(
    inicio: date,
    fim: date,
    _: m.Usuario = Depends(usuario_atual),
    db: Session = Depends(get_db),
):
    """Internações do período ligadas à Fila Cirúrgica (pelo prontuário), por ano de entrada na fila."""
    entradas = [r for r in _internacoes(db, m.Internacao.data_internacao, inicio, fim) if not r.leito_virtual]
    prons = {r.prontuario for r in entradas if r.prontuario}
    fila = defaultdict(list)
    if prons:
        for f in db.scalars(select(m.FilaCirurgica).where(m.FilaCirurgica.prontuario.in_(prons))):
            fila[f.prontuario].append(f)
    ligados = []
    for r in entradas:
        cands = [f for f in fila.get(r.prontuario, []) if f.data_entrada <= r.data_internacao]
        if cands:
            f = max(cands, key=lambda x: x.data_entrada)
            ligados.append((r, f))
    anos = sorted({f.data_entrada.year for _, f in ligados})
    matriz = defaultdict(Counter)
    for _r, f in ligados:
        matriz[f.especialidade][f.data_entrada.year] += 1
    esperas = [(r.data_internacao - f.data_entrada).days for r, f in ligados]
    proc = Counter(f.procedimento for _, f in ligados)
    return {
        "internacoes": len(entradas),
        "com_vinculo": len(ligados),
        "percentual": round(100 * len(ligados) / len(entradas), 1) if entradas else None,
        "mediana_espera_dias": mediana(esperas),
        "acima_1_ano": sum(1 for e in esperas if e > 365),
        "anos": anos,
        "matriz": sorted([{"especialidade": e, "valores": {str(a): c.get(a, 0) for a in anos}, "total": sum(c.values())}
                          for e, c in matriz.items()], key=lambda x: -x["total"]),
        "por_ano": [{"ano": a, "valor": sum(c.get(a, 0) for c in matriz.values())} for a in anos],
        "procedimentos": [{"procedimento": p, "valor": v} for p, v in proc.most_common(15)],
    }


LISTAS = {
    "internados": "Internados no censo",
    "status": "Status dos leitos no censo",
    "impedidos": "Leitos impedidos (bloqueios)",
    "reservas": "Reservas",
    "entradas": "Internações (entradas)",
    "saidas": "Saídas hospitalares",
    "transferencias": "Movimentações internas",
    "passagens": "Passagens por leito",
    "ocupacao": "Ocupação diária",
}


def _ordenar(linhas: list[dict], campo: str | None, desc: bool) -> list[dict]:
    if not campo:
        return linhas
    com = [x for x in linhas if x.get(campo) is not None]
    sem = [x for x in linhas if x.get(campo) is None]
    com.sort(key=lambda x: (str(type(x[campo])), x[campo]), reverse=desc)
    return com + sem


@router.get("/registros")
def registros(
    lista: str = Query("internados", pattern="^(" + "|".join(LISTAS) + ")$"),
    inicio: date | None = None,
    fim: date | None = None,
    predio: int | None = None,
    andar: int | None = None,
    setor: list[str] = Query(default=[]),
    ordenar: str | None = None,
    desc: bool = False,
    pagina_n: int = Query(1, alias="pagina", ge=1),
    por_pagina: int = Query(25, ge=5, le=10000),
    u: m.Usuario = Depends(usuario_atual),
    db: Session = Depends(get_db),
):
    """Tabelas detalhadas da Gestão de Leitos, todas com a mesma forma: colunas + linhas."""
    fim = fim or hoje_local()
    inicio = inicio or fim - timedelta(days=30)
    ident = ve_identificacao(u)
    nome = (lambda s: s if ident else mascarar_nome(s))  # noqa: E731
    C = lambda chave, rotulo, tipo="texto": {"chave": chave, "rotulo": rotulo, "tipo": tipo}  # noqa: E731
    linhas: list[dict] = []
    ref = None

    if lista in ("internados", "status", "reservas"):
        imp = _ultima_importacao(db, "leitos_hospitalar", fim)
        censo = _filtrar(_censo(db, imp), predio, andar, setor) if imp else []
        ref = imp.referencia if imp else None
        agora = ref or agora_local()
        if lista == "internados":
            colunas = [C("leito", "Leito"), C("setor", "Setor"), C("paciente", "Paciente"), C("prontuario", "Prontuário"),
                       C("sexo", "Sexo"), C("cid", "CID"), C("internado_desde", "Internado desde", "datahora"),
                       C("dias", "Dias", "numero"), C("situacao", "Situação")]
            for c in censo:
                if c.status not in OCUPADOS or c.leito.virtual:
                    continue
                linhas.append({"leito": c.leito.codigo, "setor": c.leito.setor, "paciente": nome(c.paciente) if c.paciente else None,
                               "prontuario": c.prontuario if ident else None, "sexo": c.sexo, "cid": c.cid,
                               "internado_desde": c.data_internacao,
                               "dias": (agora - c.data_internacao).days if c.data_internacao else None,
                               "situacao": c.situacao_permanencia})
        elif lista == "status":
            colunas = [C("leito", "Leito"), C("enfermaria", "Enf."), C("setor", "Setor"), C("status", "Status", "status"),
                       C("paciente", "Paciente"), C("desde", "Desde", "datahora"), C("motivo", "Motivo")]
            for c in censo:
                desde = c.data_internacao_leito if c.status in OCUPADOS else c.data_impedimento if c.status == "IMPEDIDO" else c.reserva_solicitada_em
                linhas.append({"leito": c.leito.codigo, "enfermaria": c.leito.enfermaria_num, "setor": c.leito.setor,
                               "status": c.status, "paciente": nome(c.paciente) if c.paciente else None, "desde": desde,
                               "motivo": c.motivo_impedimento})
        else:
            colunas = [C("leito", "Leito"), C("setor", "Setor"), C("paciente", "Reserva para"),
                       C("solicitada", "Solicitada em", "datahora"), C("previsao", "Previsão", "datahora"),
                       C("espera_h", "Horas aguardando", "numero")]
            for c in censo:
                if c.status != "RESERVADO":
                    continue
                linhas.append({"leito": c.leito.codigo, "setor": c.leito.setor,
                               "paciente": nome(c.reserva_paciente) if c.reserva_paciente else None,
                               "solicitada": c.reserva_solicitada_em, "previsao": c.reserva_previsao,
                               "espera_h": round((agora - c.reserva_solicitada_em).total_seconds() / 3600, 1) if c.reserva_solicitada_em else None})

    elif lista == "impedidos" and (eps := _episodios(db, inicio, fim, predio, andar, setor)):
        colunas = [C("leito", "Leito"), C("setor", "Setor"), C("tipo_clinico", "Tipo clínico"), C("motivo", "Motivo"),
                   C("inicio", "Início do bloqueio", "data"), C("liberacao", "Liberação", "data"),
                   C("dias", "Dias bloqueado", "numero"), C("situacao", "Situação", "status"), C("motivo_liberacao", "Observação da liberação")]
        hoje = min(fim, hoje_local())
        for e in eps:
            linhas.append({"leito": e.codigo, "setor": e.setor, "tipo_clinico": e.tipo_clinico, "motivo": e.motivo,
                           "inicio": e.data_impedimento, "liberacao": e.data_liberacao,
                           "dias": ((e.data_liberacao or hoje) - e.data_impedimento).days,
                           "situacao": "LIBERADO" if e.data_liberacao and e.data_liberacao <= fim else "IMPEDIDO",
                           "motivo_liberacao": e.motivo_liberacao})

    elif lista == "impedidos":
        colunas = [C("leito", "Leito"), C("setor", "Setor"), C("motivo", "Motivo"), C("inicio", "Início do bloqueio", "datahora"),
                   C("ultimo", "Último censo bloqueado", "datahora"), C("censos", "Censos bloqueados", "numero"),
                   C("situacao", "Situação", "status")]
        diarias = _imps_diarias(db, inicio, fim)
        episodios: dict[tuple, dict] = {}
        ultimo_censo = diarias[-1][1].id if diarias else None
        for _d, i in diarias:
            for c in _filtrar(_censo(db, i), predio, andar, setor):
                if c.status != "IMPEDIDO" or c.leito.virtual:
                    continue
                k = (c.leito.id, c.motivo_impedimento, c.data_impedimento)
                e = episodios.setdefault(k, {"leito": c.leito.codigo, "setor": c.leito.setor,
                                             "motivo": c.motivo_impedimento or "Sem motivo informado",
                                             "inicio": c.data_impedimento or i.referencia, "censos": 0})
                e["censos"] += 1
                e["ultimo"] = i.referencia
                e["situacao"] = "IMPEDIDO" if i.id == ultimo_censo else "LIBERADO"
        linhas = list(episodios.values())

    elif lista in ("entradas", "saidas"):
        I = m.Internacao
        campo = I.data_internacao if lista == "entradas" else I.data_alta
        colunas = [C("data", "Data", "data"), C("paciente", "Paciente"), C("prontuario", "Prontuário"),
                   C("especialidade", "Especialidade"), C("unidade", "Unidade"), C("leito", "Leito"),
                   C("internacao", "Internação", "data")]
        if lista == "saidas":
            colunas += [C("tipo", "Tipo de saída", "status"), C("dias", "Permanência (dias)", "numero")]
        for r in _internacoes(db, campo, inicio, fim):
            linhas.append({"data": r.data_internacao if lista == "entradas" else r.data_alta,
                           "paciente": nome(r.paciente), "prontuario": r.prontuario if ident else None,
                           "especialidade": r.especialidade, "unidade": r.unidade, "leito": r.leito_codigo,
                           "internacao": r.data_internacao, "tipo": r.tipo_alta,
                           "dias": round(r.tempo_internacao_horas / 24, 1) if r.tempo_internacao_horas else None,
                           "virtual": r.leito_virtual})

    elif lista in ("transferencias", "passagens"):
        P = m.PassagemLeito
        ini = datetime.combine(inicio, datetime.min.time())
        fi = datetime.combine(fim + timedelta(days=1), datetime.min.time())
        regs = list(db.scalars(select(P).where(P.entrada < fi, (P.saida.is_(None)) | (P.saida >= ini)).order_by(P.entrada)))
        cod = lambda p: f"{p.enfermaria_num}.{p.leito.lstrip('0') or '0'}"  # noqa: E731
        if lista == "passagens":
            colunas = [C("entrada", "Entrada", "datahora"), C("saida", "Saída", "datahora"), C("paciente", "Paciente"),
                       C("grupo", "Grupo"), C("clinica", "Clínica"), C("leito", "Leito"), C("horas", "Horas", "numero"),
                       C("transferencia", "Transf. interna", "simnao")]
            for p in regs:
                linhas.append({"entrada": p.entrada, "saida": p.saida, "paciente": nome(p.paciente), "grupo": p.grupo,
                               "clinica": p.tipo_clinico, "leito": cod(p), "transferencia": p.transferencia_interna,
                               "horas": round((p.saida - p.entrada).total_seconds() / 3600, 1) if p.saida else None})
        else:
            colunas = [C("data", "Data", "datahora"), C("paciente", "Paciente"), C("leito_anterior", "Leito anterior"),
                       C("leito_novo", "Leito novo"), C("clinica", "Clínica"), C("horas_anterior", "Horas no leito anterior", "numero")]
            por_pac = defaultdict(list)
            for p in db.scalars(select(P).where(P.cns.in_({p.cns for p in regs if p.cns})).order_by(P.entrada)) if regs else []:
                por_pac[p.cns].append(p)
            for p in regs:
                if not p.transferencia_interna or not (ini <= p.entrada < fi):
                    continue
                antes = [q for q in por_pac.get(p.cns, []) if q.entrada < p.entrada]
                a = antes[-1] if antes else None
                linhas.append({"data": p.entrada, "paciente": nome(p.paciente), "leito_anterior": cod(a) if a else None,
                               "leito_novo": cod(p), "clinica": p.tipo_clinico,
                               "horas_anterior": round(((a.saida or p.entrada) - a.entrada).total_seconds() / 3600, 1) if a else None})

    else:  # ocupacao
        colunas = [C("data", "Data", "data"), C("instalados", "Instalados", "numero"), C("impedidos", "Impedidos", "numero"),
                   C("reservados", "Reservados", "numero"), C("operacionais", "Operacionais", "numero"),
                   C("ocupados", "Ocupados (paciente-dia)", "numero"), C("livres", "Livres", "numero"),
                   C("taxa_ocupacao", "Taxa de ocupação", "pct")]
        diarias = _imps_diarias(db, inicio, fim)
        ag = _agregados(db, [i for _, i in diarias], predio, andar, setor)
        for d, i in diarias:
            x = ag[i.id]
            linhas.append({"data": d, **{k: x[k] for k in ("instalados", "impedidos", "reservados", "operacionais",
                                                            "ocupados", "livres", "taxa_ocupacao")}})

    padrao = {"internados": ("dias", True), "status": ("leito", False), "impedidos": ("inicio", True),
              "reservas": ("solicitada", False), "entradas": ("data", True), "saidas": ("data", True),
              "transferencias": ("data", True), "passagens": ("entrada", True), "ocupacao": ("data", False)}[lista]
    campo = ordenar if ordenar in {c["chave"] for c in colunas} else padrao[0]
    linhas = _ordenar(linhas, campo, desc if ordenar else padrao[1])
    return {"lista": lista, "titulo": LISTAS[lista], "referencia": ref, "colunas": colunas,
            "ordenado_por": campo, "desc": desc if ordenar else padrao[1], **pagina(linhas, pagina_n, por_pagina)}


@router.get("/listas")
def listas(_: m.Usuario = Depends(usuario_atual)):
    return [{"valor": k, "rotulo": v} for k, v in LISTAS.items()]


@router.get("/conciliacao")
def conciliacao(
    fim: date | None = None,
    _: m.Usuario = Depends(usuario_atual),
    db: Session = Depends(get_db),
):
    """Confere o último censo com o histórico de impedimentos: bloqueios que batem, faltam ou sobram."""
    fim = fim or hoje_local()
    imp = _ultima_importacao(db, "leitos_hospitalar", fim)
    E = m.ImpedimentoLeito
    total_hist = db.scalar(select(func.count()).select_from(E)) or 0
    if not imp or not total_hist:
        return {"referencia": imp.referencia if imp else None, "historico": total_hist, "itens": [], "resumo": {}}
    dia = imp.referencia.date()
    abertos = {}
    for e in db.scalars(select(E).where(E.data_impedimento <= dia, (E.data_liberacao.is_(None)) | (E.data_liberacao > dia))):
        abertos.setdefault((e.enfermaria_num, e.leito.lstrip("0") or "0"), e)
    itens = []
    vistos = set()
    for c in _censo(db, imp):
        if c.leito.virtual:
            continue
        k = (c.leito.enfermaria_num, c.leito.leito.lstrip("0") or "0")
        e = abertos.get(k)
        if c.status == "IMPEDIDO":
            vistos.add(k)
            if e:
                situacao = "Confere" if norm_motivo(e.motivo) == norm_motivo(c.motivo_impedimento) else "Motivo diferente"
            else:
                situacao = "Impedido sem registro no histórico"
            itens.append({"leito": c.leito.codigo, "setor": c.leito.setor, "status_censo": c.status, "motivo_censo": c.motivo_impedimento,
                          "motivo_historico": e.motivo if e else None, "inicio": e.data_impedimento if e else (c.data_impedimento.date() if c.data_impedimento else None),
                          "situacao": situacao})
        elif e:
            vistos.add(k)
            itens.append({"leito": c.leito.codigo, "setor": c.leito.setor, "status_censo": c.status, "motivo_censo": None,
                          "motivo_historico": e.motivo, "inicio": e.data_impedimento,
                          "situacao": "Bloqueio aberto, mas leito " + ("ocupado" if c.status in OCUPADOS else c.status.lower())})
    for k, e in abertos.items():
        if k not in vistos:
            itens.append({"leito": e.codigo, "setor": e.setor, "status_censo": "Fora do censo", "motivo_censo": None,
                          "motivo_historico": e.motivo, "inicio": e.data_impedimento, "situacao": "Bloqueio aberto de leito fora do censo"})
    ordem = {"Confere": 3, "Motivo diferente": 1}
    itens.sort(key=lambda x: (ordem.get(x["situacao"], 0), x["leito"]))
    return {"referencia": imp.referencia, "historico": total_hist, "resumo": dict(Counter(x["situacao"] for x in itens)), "itens": itens}


def norm_motivo(v: str | None) -> str:
    import unicodedata
    s = unicodedata.normalize("NFKD", (v or "").upper())
    return "".join(ch for ch in s if ch.isalnum())
