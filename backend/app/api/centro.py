"""Tela Centro Cirúrgico: produção, suspensões, uso das salas e registros."""

import calendar
from collections import Counter, defaultdict
from datetime import date, datetime, time, timedelta
from statistics import median

from fastapi import APIRouter, Depends, Query
from sqlalchemy import or_, select
from sqlalchemy.orm import Session

from .. import models as m
from ..db import get_db
from ..deps import mascarar_nome, usuario_atual, ve_identificacao
from .util import pagina
from ..relogio import hoje as hoje_local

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
        hoje = hoje_local()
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


# --------------------------------------------------------------------------- análises por aba

def _pct(a: float, b: float) -> float | None:
    return round(100 * a / b, 1) if b else None


def _media(v: list[float]) -> int | None:
    return round(sum(v) / len(v)) if v else None


def _espera_fila(db: Session, cirurgias: list[m.Cirurgia]) -> dict[int, date]:
    """Data de entrada na fila de cada cirurgia, ligando pelo CNS (a entrada mais recente até o dia da cirurgia)."""
    cns = {c.cns for c in cirurgias if c.cns}
    if not cns:
        return {}
    F = m.FilaCirurgica
    entradas = defaultdict(list)
    for c_cns, d in db.execute(select(F.cns, F.data_entrada).where(F.cns.in_(cns))):
        entradas[c_cns].append(d)
    out = {}
    for c in cirurgias:
        validas = [d for d in entradas.get(c.cns, []) if d <= c.data]
        if validas:
            out[c.id] = max(validas)
    return out


@router.get("/realizadas")
def analise_realizadas(f: Filtros = Depends(), _: m.Usuario = Depends(usuario_atual), db: Session = Depends(get_db)):
    real = [c for c in db.scalars(f.consulta()) if c.status == "Realizada"]
    minutos = {c.id: mi for c in real if (mi := _minutos(c)) is not None}
    entrada = _espera_fila(db, real)
    esperas = [(c.data - entrada[c.id]).days for c in real if c.id in entrada]
    anos = sorted({d.year for d in entrada.values()})
    matriz = defaultdict(Counter)
    for c in real:
        matriz[c.especialidade or "Não identificada"][entrada[c.id].year if c.id in entrada else "sem"] += 1
    esp_proc = defaultdict(list)
    for c in real:
        esp_proc[(c.especialidade or "Não identificada", c.procedimento)].append(minutos.get(c.id))
    return {
        "realizadas": len(real),
        "eletivas": sum(1 for c in real if c.tipo != "Emergência"),
        "emergencias": sum(1 for c in real if c.tipo == "Emergência"),
        "duracao_media_min": _media(list(minutos.values())),
        "com_duracao": len(minutos),
        "mediana_espera_fila_dias": round(median(esperas)) if esperas else None,
        "com_vinculo_fila": len(esperas),
        "procedimentos": [{"procedimento": p, "total": n} for p, n in Counter(c.procedimento for c in real).most_common()],
        "por_porte": dict(sorted(Counter(_porte(mi) for mi in minutos.values()).items())),
        "matriz_ano_fila": {
            "anos": list(range(anos[0], anos[-1] + 1)) if anos else [],
            "linhas": [{"especialidade": e, "valores": {str(k): v for k, v in cnt.items()}, "total": sum(cnt.values())}
                       for e, cnt in sorted(matriz.items(), key=lambda x: -sum(x[1].values()))],
        },
        "especialidade_procedimento": sorted(
            [{"especialidade": e, "procedimento": p, "realizadas": len(v), "duracao_media_min": _media([x for x in v if x is not None])}
             for (e, p), v in esp_proc.items()], key=lambda x: -x["realizadas"]),
    }


@router.get("/suspensas")
def analise_suspensas(f: Filtros = Depends(), _: m.Usuario = Depends(usuario_atual), db: Session = Depends(get_db)):
    regs = list(db.scalars(f.consulta()))
    susp = [c for c in regs if _suspensa(c)]
    prog = [c for c in regs if _programada(c)]
    motivos = Counter(c.justificativa_cancelamento or "Sem motivo informado" for c in susp)
    por_esp = defaultdict(lambda: {"suspensas": 0, "programadas": 0})
    for c in prog:
        e = por_esp[c.especialidade or "Não identificada"]
        e["programadas"] += 1
        e["suspensas"] += _suspensa(c)
    taxas = sorted([{"especialidade": k, **v, "taxa": _pct(v["suspensas"], v["programadas"])} for k, v in por_esp.items() if v["suspensas"]],
                   key=lambda x: (-(x["taxa"] or 0), -x["suspensas"]))
    por_dia = Counter(c.data.isoformat() for c in susp)
    dias = sorted({c.data.isoformat() for c in regs})
    principal = motivos.most_common(1)[0] if motivos else None
    return {
        "suspensas": len(susp),
        "programadas": len(prog),
        "taxa_suspensao": _pct(len(susp), len(prog)),
        "principal_motivo": {"motivo": principal[0], "total": principal[1]} if principal else None,
        "maior_taxa": taxas[0] if taxas else None,
        "por_dia": [{"data": d, "suspensas": por_dia[d]} for d in dias],
        "motivos": dict(motivos.most_common()),
        "taxa_por_especialidade": taxas,
        "procedimentos": [{"procedimento": p, "total": n} for p, n in Counter(c.procedimento for c in susp).most_common()],
    }


@router.get("/salas")
def analise_salas(f: Filtros = Depends(), _: m.Usuario = Depends(usuario_atual), db: Session = Depends(get_db)):
    regs = list(db.scalars(f.consulta()))
    real = sorted([c for c in regs if c.status == "Realizada" and _minutos(c) is not None], key=lambda c: c.entrada_sala)
    sessoes = defaultdict(list)  # (data, sala) -> cirurgias realizadas em ordem de entrada
    for c in real:
        sessoes[(c.data, c.sala)].append(c)
    resumo, intervalos, atrasos, tempo_cir = [], [], [], 0
    for (d, sala), cs in sorted(sessoes.items(), key=lambda x: (x[0][0], x[0][1]), reverse=True):
        gaps = [int((b.entrada_sala - a.saida_sala).total_seconds() // 60) for a, b in zip(cs, cs[1:])
                if b.entrada_sala >= a.saida_sala]
        intervalos += gaps
        eletivas = [c for c in cs if c.tipo != "Emergência"]
        atraso = max(0, int((eletivas[0].entrada_sala - datetime.combine(d, HORA_REFERENCIA)).total_seconds() // 60)) if eletivas else None
        if atraso is not None:
            atrasos.append(atraso)
        usado = sum(_minutos(c) + PREPARO_MIN for c in cs)
        resumo.append({"data": d, "sala": sala, "quantidade": len(cs), "primeira_entrada": cs[0].entrada_sala,
                       "ultima_saida": max(c.saida_sala for c in cs), "atraso_min": atraso,
                       "intervalo_medio_min": _media(gaps), "minutos_utilizados": usado})
    for c in real:
        if c.inicio_cirurgia and c.fim_cirurgia and c.fim_cirurgia >= c.inicio_cirurgia:
            tempo_cir += int((c.fim_cirurgia - c.inicio_cirurgia).total_seconds() // 60)
    em_sala = sum(_minutos(c) for c in real)
    preparo = PREPARO_MIN * len(real)
    disponivel = _minutos_disponiveis(db, f.inicio, f.fim, set(f.sala) or None)
    por_dia = defaultdict(lambda: {"minutos": 0, "sessoes": 0, "realizadas": 0})
    for r in resumo:
        k = r["data"].isoformat()
        por_dia[k]["minutos"] += r["minutos_utilizados"]
        por_dia[k]["sessoes"] += 1
        por_dia[k]["realizadas"] += r["quantidade"]
    por_sala = defaultdict(int)
    for r in resumo:
        por_sala[r["sala"]] += r["minutos_utilizados"]
    # Linha do tempo: últimas 14 sessões de cada sala.
    linha = defaultdict(list)
    for (d, sala), cs in sorted(sessoes.items(), reverse=True):
        if len(linha[sala]) < 14:
            linha[sala].append({"data": d, "blocos": [{"inicio": c.entrada_sala, "fim": c.saida_sala, "tipo": c.tipo,
                                                       "procedimento": c.procedimento} for c in cs]})
    return {
        "minutos_disponiveis": disponivel,
        "minutos_utilizados": em_sala + preparo,
        "taxa_utilizacao": _pct(em_sala + preparo, disponivel) if disponivel else None,
        "atraso_medio_min": _media(atrasos),
        "intervalo_medio_min": _media(intervalos),
        "intervalos_validos": len(intervalos),
        "produtividade": round(len(real) / len(resumo), 2) if resumo else None,
        "sessoes": len(resumo),
        "composicao": {"Tempo em cirurgia": tempo_cir, "Anestesia, posicionamento e saída": max(0, em_sala - tempo_cir), "Preparo (30 min por cirurgia)": preparo},
        "por_dia": [{"data": k, "horas": round(v["minutos"] / 60, 1), "produtividade": round(v["realizadas"] / v["sessoes"], 2)}
                    for k, v in sorted(por_dia.items())],
        "por_sala": sorted([{"sala": k, "minutos": v} for k, v in por_sala.items()], key=lambda x: -x["minutos"]),
        "resumo": resumo,
        "linha_do_tempo": {k: list(reversed(v)) for k, v in sorted(linha.items())},
    }


def _indicadores_mes(regs: list[m.Cirurgia]) -> dict:
    real = [c for c in regs if c.status == "Realizada"]
    susp = [c for c in regs if _suspensa(c)]
    prog = [c for c in regs if _programada(c)]
    mins = [mi for c in real if (mi := _minutos(c)) is not None]
    primeiras: dict[tuple, m.Cirurgia] = {}
    for c in real:
        if c.entrada_sala and c.tipo != "Emergência":
            k = (c.data, c.sala)
            if k not in primeiras or c.entrada_sala < primeiras[k].entrada_sala:
                primeiras[k] = c
    atraso_esp = defaultdict(int)
    atrasos = []
    for (d, _), c in primeiras.items():
        a = max(0, int((c.entrada_sala - datetime.combine(d, HORA_REFERENCIA)).total_seconds() // 60))
        atrasos.append(a)
        atraso_esp[c.especialidade or "Não identificada"] += a
    esp = defaultdict(lambda: {"realizadas": 0, "suspensas": 0, "programadas": 0, "minutos": []})
    for c in prog:
        esp[c.especialidade or "Não identificada"]["programadas"] += 1
    for c in real:
        e = esp[c.especialidade or "Não identificada"]
        e["realizadas"] += 1
        if (mi := _minutos(c)) is not None:
            e["minutos"].append(mi)
    for c in susp:
        esp[c.especialidade or "Não identificada"]["suspensas"] += 1
    pior = max(atraso_esp.items(), key=lambda x: x[1]) if atraso_esp else None
    return {
        "programadas": len(prog), "realizadas": len(real), "suspensas": len(susp),
        "eletivas_realizadas": sum(1 for c in real if c.tipo != "Emergência"),
        "emergencias_realizadas": sum(1 for c in real if c.tipo == "Emergência"),
        "taxa_suspensao": _pct(len(susp), len(prog)),
        "minutos_utilizados": sum(mins) + PREPARO_MIN * len(mins),
        "duracao_media_min": _media(mins),
        "atraso_medio_min": _media(atrasos),
        "primeiras_entradas": len(atrasos),
        "maior_atraso_especialidade": {"especialidade": pior[0], "minutos": pior[1]} if pior else None,
        "motivos": dict(Counter(c.justificativa_cancelamento or "Sem motivo informado" for c in susp).most_common()),
        "por_especialidade": {k: {"realizadas": v["realizadas"], "suspensas": v["suspensas"], "programadas": v["programadas"],
                                  "taxa_suspensao": _pct(v["suspensas"], v["programadas"]), "duracao_media_min": _media(v["minutos"])}
                              for k, v in esp.items()},
    }


@router.get("/mensal")
def mensal(ano: int, mes: int = Query(ge=1, le=12), _: m.Usuario = Depends(usuario_atual), db: Session = Depends(get_db)):
    """Relatório por mês (Indicadores e Executiva): série do ano, mês escolhido, mês anterior e acumulado."""
    C = m.Cirurgia
    ini_ant = date(ano - 1, 12, 1) if mes == 1 else date(ano, mes - 1, 1)
    regs = list(db.scalars(select(C).where(C.data >= min(date(ano, 1, 1), ini_ant), C.data <= date(ano, 12, 31))))
    meses = []
    for mm in range(1, 13):
        r = _indicadores_mes([c for c in regs if c.data.year == ano and c.data.month == mm])
        if r["programadas"] or r["realizadas"]:
            meses.append({"mes": f"{ano}-{mm:02d}", "realizadas": r["realizadas"], "suspensas": r["suspensas"],
                          "programadas": r["programadas"], "taxa_suspensao": r["taxa_suspensao"],
                          "horas_utilizadas": round(r["minutos_utilizados"] / 60), "atraso_medio_min": r["atraso_medio_min"]})
    atual = _indicadores_mes([c for c in regs if c.data.year == ano and c.data.month == mes])
    anterior = _indicadores_mes([c for c in regs if (c.data.year, c.data.month) == (ini_ant.year, ini_ant.month)])
    acumulado = _indicadores_mes([c for c in regs if c.data.year == ano and c.data.month <= mes])
    disp = _minutos_disponiveis(db, date(ano, mes, 1), date(ano, mes, calendar.monthrange(ano, mes)[1]), None)
    return {"ano": ano, "mes": mes, "meses": meses, "atual": atual, "anterior": anterior, "acumulado": acumulado,
            "taxa_utilizacao": _pct(atual["minutos_utilizados"], disp) if disp else None}
