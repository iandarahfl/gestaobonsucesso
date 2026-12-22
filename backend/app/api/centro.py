"""Tela Centro Cirúrgico: produção, suspensões, uso das salas e registros."""

from collections import Counter, defaultdict
from datetime import date, datetime, time, timedelta

from fastapi import APIRouter, Depends, Query
from sqlalchemy import or_, select
from sqlalchemy.orm import Session

from .. import models as m
from ..db import get_db
from ..deps import mascarar_nome, usuario_atual, ve_identificacao
from .util import pagina

router = APIRouter(prefix="/api/centro", tags=["centro cirúrgico"])

PREPARO_MIN = 30  # minutos de preparo somados a cada cirurgia realizada (regra usada na referência)
HORA_REFERENCIA = time(7, 0)  # horário de referência da primeira cirurgia
STAND_BY = "STAND BY"


class Filtros:
    def __init__(
        self,
        inicio: date | None = None,
        fim: date | None = None,
        especialidade: list[str] = Query(default=[]),
        sala: list[str] = Query(default=[]),
        status: list[str] = Query(default=[]),
        tipo: list[str] = Query(default=[]),
        complexidade: list[str] = Query(default=[]),
        busca: str | None = None,
    ):
        hoje = date.today()
        self.inicio = inicio or hoje.replace(day=1)
        self.fim = fim or hoje
        self.especialidade, self.sala, self.status, self.tipo = especialidade, sala, status, tipo
        self.complexidade, self.busca = complexidade, busca

    def consulta(self, incluir_status: bool = True):
        C = m.Cirurgia
        q = select(C).where(C.data >= self.inicio, C.data <= self.fim)
        pares = [(C.especialidade, self.especialidade), (C.sala, self.sala), (C.tipo, self.tipo),
                 (C.complexidade, self.complexidade)]
        if incluir_status:
            pares.append((C.status, self.status))
        for col, vals in pares:
            if vals:
                q = q.where(col.in_(vals))
        if self.busca:
            b = f"%{self.busca.strip()}%"
            q = q.where(or_(C.paciente.ilike(b), C.cns.ilike(b), C.prontuario.ilike(b), C.procedimento.ilike(b)))
        return q


def _suspensa(c: m.Cirurgia) -> bool:
    return c.status == "Cancelada" and STAND_BY not in (c.justificativa_cancelamento or "").upper()


def _programada(c: m.Cirurgia) -> bool:
    """Eletiva que estava no mapa: realizada, suspensa, atrasada ou agendada (stand by cancelado não conta)."""
    return c.tipo != "Emergência" and c.status in ("Realizada", "Cancelada", "Atrasada", "Agendada") and not (
        c.status == "Cancelada" and not _suspensa(c))


def _minutos(c: m.Cirurgia) -> int | None:
    if c.status != "Realizada" or not c.entrada_sala or not c.saida_sala or c.saida_sala < c.entrada_sala:
        return None
    return int((c.saida_sala - c.entrada_sala).total_seconds() // 60)


def _porte(minutos: int) -> str:
    h = minutos / 60
    return "Porte 1 (até 2h)" if h <= 2 else "Porte 2 (2h a 4h)" if h <= 4 else "Porte 3 (4h a 6h)" if h <= 6 else "Porte 4 (acima de 6h)"


def _minutos_disponiveis(db: Session, inicio: date, fim: date, salas: set[str] | None) -> int | None:
    """Soma a grade de horários no período. Sem grade cadastrada, devolve None (taxa indisponível)."""
    grades = db.execute(
        select(m.SalaGrade, m.SalaCirurgica.nome).join(m.SalaCirurgica)
        .where(m.SalaGrade.vigente_de <= fim)
    ).all()
    if not grades:
        return None
    total, d = 0, inicio
    while d <= fim:
        for g, nome in grades:
            if salas and nome not in salas:
                continue
            if g.dia_semana == d.weekday() and g.vigente_de <= d and (g.vigente_ate is None or g.vigente_ate >= d):
                total += g.minutos_disponiveis
        d += timedelta(days=1)
    return total


@router.get("/opcoes")
def opcoes(_: m.Usuario = Depends(usuario_atual), db: Session = Depends(get_db)):
    C = m.Cirurgia

    def dist(col):
        return [v for v in db.scalars(select(col).distinct().order_by(col)) if v]

    return {"especialidade": dist(C.especialidade), "sala": dist(C.sala), "status": dist(C.status),
            "tipo": dist(C.tipo), "complexidade": dist(C.complexidade)}


@router.get("/resumo")
def resumo(f: Filtros = Depends(), _: m.Usuario = Depends(usuario_atual), db: Session = Depends(get_db)):
    regs = list(db.scalars(f.consulta()))
    realizadas = [c for c in regs if c.status == "Realizada"]
    suspensas = [c for c in regs if _suspensa(c)]
    programadas = [c for c in regs if _programada(c)]
    pendentes = [c for c in regs if c.status == "Atrasada"]
    minutos = [(c, mi) for c in realizadas if (mi := _minutos(c)) is not None]
    usado = sum(mi + PREPARO_MIN for _, mi in minutos)
    disponivel = _minutos_disponiveis(db, f.inicio, f.fim, set(f.sala) or None)

    # Duração do período anterior para comparação.
    dias = (f.fim - f.inicio).days + 1
    ant = Filtros(inicio=f.inicio - timedelta(days=dias), fim=f.inicio - timedelta(days=1),
                  especialidade=f.especialidade, sala=f.sala, status=f.status, tipo=f.tipo,
                  complexidade=f.complexidade, busca=f.busca)
    regs_ant = list(db.scalars(ant.consulta()))
    real_ant = sum(1 for c in regs_ant if c.status == "Realizada")
    susp_ant = sum(1 for c in regs_ant if _suspensa(c))
    prog_ant = sum(1 for c in regs_ant if _programada(c))
    min_ant = [mi for c in regs_ant if (mi := _minutos(c)) is not None]
    usado_ant = sum(mi + PREPARO_MIN for mi in min_ant)
    taxa_ant = round(100 * susp_ant / prog_ant, 1) if prog_ant else None

    por_dia = defaultdict(lambda: {"realizadas": 0, "suspensas": 0, "programadas": 0, "minutos": 0})
    for c in regs:
        k = c.data.isoformat()
        if c.status == "Realizada":
            por_dia[k]["realizadas"] += 1
            por_dia[k]["minutos"] += (_minutos(c) or 0)
        elif _suspensa(c):
            por_dia[k]["suspensas"] += 1
        if _programada(c):
            por_dia[k]["programadas"] += 1

    por_sala = defaultdict(lambda: {"realizadas": 0, "suspensas": 0, "minutos": 0, "taxa_utilizacao": None})
    for c in regs:
        if c.status == "Realizada":
            por_sala[c.sala]["realizadas"] += 1
        elif _suspensa(c):
            por_sala[c.sala]["suspensas"] += 1
    for c, mi in minutos:
        por_sala[c.sala]["minutos"] += mi
    for nome, v in por_sala.items():
        disp = _minutos_disponiveis(db, f.inicio, f.fim, {nome})
        if disp:
            v["taxa_utilizacao"] = round(100 * (v["minutos"] + PREPARO_MIN * v["realizadas"]) / disp, 1)

    por_esp = defaultdict(lambda: {"realizadas": 0, "suspensas": 0})
    for c in regs:
        e = c.especialidade or "Não identificada"
        if c.status == "Realizada":
            por_esp[e]["realizadas"] += 1
        elif _suspensa(c):
            por_esp[e]["suspensas"] += 1

    # Atraso da primeira cirurgia eletiva de cada sala/dia em relação às 07h00.
    primeiras: dict[tuple[date, str], datetime] = {}
    for c in realizadas:
        if c.entrada_sala and c.tipo != "Emergência":
            k = (c.data, c.sala)
            if k not in primeiras or c.entrada_sala < primeiras[k]:
                primeiras[k] = c.entrada_sala
    atrasos = [max(0, int((e - datetime.combine(d, HORA_REFERENCIA)).total_seconds() // 60))
               for (d, _), e in primeiras.items()]

    def var(atual, anterior):
        return None if not anterior else round(100 * (atual - anterior) / anterior, 1)

    return {
        "periodo": {"inicio": f.inicio, "fim": f.fim},
        "realizadas": len(realizadas),
        "realizadas_variacao": var(len(realizadas), real_ant),
        "programadas": len(programadas),
        "programadas_variacao": var(len(programadas), prog_ant),
        "eletivas_realizadas": sum(1 for c in realizadas if c.tipo != "Emergência"),
        "suspensas": len(suspensas),
        "suspensas_variacao": var(len(suspensas), susp_ant),
        "taxa_suspensao": round(100 * len(suspensas) / len(programadas), 1) if programadas else None,
        "taxa_suspensao_anterior": taxa_ant,
        "pendentes_registro": len(pendentes),
        "emergencias": sum(1 for c in realizadas if c.tipo == "Emergência"),
        "minutos_utilizados": usado,
        "minutos_utilizados_variacao": var(usado, usado_ant),
        "minutos_disponiveis": disponivel,
        "taxa_utilizacao": round(100 * usado / disponivel, 1) if disponivel else None,
        "duracao_media_min": round(sum(mi for _, mi in minutos) / len(minutos)) if minutos else None,
        "atraso_medio_primeira_min": round(sum(atrasos) / len(atrasos)) if atrasos else None,
        "por_dia": [{"data": k, **v} for k, v in sorted(por_dia.items())],
        "por_sala": sorted([{"sala": k, **v} for k, v in por_sala.items()], key=lambda x: x["sala"]),
        "por_especialidade": sorted([{"especialidade": k, **v} for k, v in por_esp.items()],
                                    key=lambda x: -x["realizadas"]),
        "por_complexidade": dict(Counter(c.complexidade or "Não informada" for c in realizadas)),
        "por_porte": dict(sorted(Counter(_porte(mi) for _, mi in minutos).items())),
        "motivos_suspensao": dict(Counter(c.justificativa_cancelamento or "Sem motivo informado" for c in suspensas).most_common()),
        "status": dict(Counter(c.status for c in regs)),
    }


ORDENACOES = {
    "data": lambda c: (c.data, c.sala or "", c.entrada_sala or datetime.min),
    "sala": lambda c: (c.sala or "", c.data, c.entrada_sala or datetime.min),
    "especialidade": lambda c: (c.especialidade or "", c.data),
    "duracao": lambda c: (_minutos(c) or -1, c.data),
    "status": lambda c: (c.status or "", c.data),
    "motivo": lambda c: (c.justificativa_cancelamento or "", c.data),
}


@router.get("/registros")
def registros(
    f: Filtros = Depends(),
    grupo: str = Query("todos", pattern="^(todos|realizadas|suspensas)$"),
    pagina_n: int = Query(1, alias="pagina", ge=1),
    por_pagina: int = Query(25, ge=5, le=10000),
    ordenar: str = Query("data", pattern="^(" + "|".join(ORDENACOES) + ")$"),
    desc: bool = True,
    u: m.Usuario = Depends(usuario_atual),
    db: Session = Depends(get_db),
):
    regs = list(db.scalars(f.consulta()))
    if grupo == "realizadas":
        regs = [c for c in regs if c.status == "Realizada"]
    elif grupo == "suspensas":
        regs = [c for c in regs if _suspensa(c)]
    # Data mais recente primeiro, mas dentro do dia na ordem das salas e horários.
    regs.sort(key=lambda c: (c.sala or "", c.entrada_sala or datetime.min))
    regs.sort(key=lambda c: ORDENACOES[ordenar](c)[0], reverse=desc)
    res = pagina(regs, pagina_n, por_pagina)
    ident = ve_identificacao(u)
    res["itens"] = [
        {"id": c.id, "data": c.data, "sala": c.sala, "especialidade": c.especialidade,
         "paciente": c.paciente if ident else mascarar_nome(c.paciente), "prontuario": c.prontuario if ident else None,
         "procedimento": c.procedimento, "lateralidade": c.lateralidade, "status": c.status, "tipo": c.tipo,
         "complexidade": c.complexidade, "entrada_sala": c.entrada_sala, "saida_sala": c.saida_sala, "duracao_min": _minutos(c),
         "cirurgioes": c.cirurgioes, "anestesistas": c.anestesistas,
         "justificativa": c.justificativa_cancelamento, "posicao_fila": c.posicao_fila, "sem_fila": c.sem_fila}
        for c in res["itens"]
    ]
    return res
