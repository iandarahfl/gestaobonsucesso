"""Tela Fila Cirúrgica: indicadores, especialidades, pacientes em fila, saídas e ficha do paciente."""

from collections import Counter, defaultdict
from datetime import date, timedelta
from statistics import median

from fastapi import APIRouter, Depends, HTTPException, Query
from sqlalchemy import func, or_, select
from sqlalchemy.orm import Session, selectinload

from .. import models as m
from ..db import get_db
from ..deps import exigir, mascarar_nome, usuario_atual, ve_identificacao
from ..schemas import ObservacaoCriar
from .sapc import status_fila
from .util import fim_do_mes, meses_ate, pagina
from ..relogio import hoje as hoje_local

router = APIRouter(prefix="/api/fila", tags=["fila cirúrgica"])

# Faixas de espera (dias) com a gravidade usada nas cores da tela.
FAIXAS_ESPERA = [("Até 90 dias", 0, 90, "ok"), ("91 a 180 dias", 91, 180, "info"),
                 ("181 a 365 dias", 181, 365, "alerta"), ("Acima de 365 dias", 366, None, "perigo")]


class Filtros:
    def __init__(
        self,
        recorte: date | None = None,
        especialidade: list[str] = Query(default=[]),
        procedimento: list[str] = Query(default=[]),
        situacao: list[str] = Query(default=[]),
        prioridade: list[str] = Query(default=[]),
        complexidade: list[str] = Query(default=[]),
        sexo: list[str] = Query(default=[]),
        ano_entrada: list[int] = Query(default=[]),
        judicializada: bool | None = None,
        cid: str | None = None,
        busca: str | None = None,
        idade_max: int | None = None,
        espera_min: int | None = None,
        espera_max: int | None = None,
    ):
        self.recorte = recorte or hoje_local()
        self.especialidade, self.procedimento, self.situacao = especialidade, procedimento, situacao
        self.prioridade, self.complexidade, self.sexo, self.ano_entrada = prioridade, complexidade, sexo, ano_entrada
        self.judicializada, self.cid, self.busca = judicializada, cid, busca
        self.idade_max, self.espera_min, self.espera_max = idade_max, espera_min, espera_max

    def aplicar(self, q):
        F = m.FilaCirurgica
        for col, vals in ((F.especialidade, self.especialidade), (F.procedimento, self.procedimento),
                          (F.prioridade, self.prioridade), (F.complexidade, self.complexidade), (F.sexo, self.sexo)):
            if vals:
                q = q.where(col.in_(vals))
        if self.judicializada is not None:
            q = q.where(F.judicializada.is_(self.judicializada))
        if self.cid:
            q = q.where(F.cid.ilike(f"{self.cid}%"))
        if self.busca:
            b = f"%{self.busca.strip()}%"
            q = q.where(or_(F.nome.ilike(b), F.cns.ilike(b), F.prontuario.ilike(b)))
        return q


# "Em fila, aguardando melhora clínica (prazo até 180 dias)" não conta como fila (definição da chefia, 2026-12-31):
# é acompanhado à parte até o status mudar no SMSRio.
PRAZO_MELHORA_DIAS = 180
AVISO_MELHORA_DIAS = 30


def _limite_melhora(f: m.FilaCirurgica) -> date | None:
    if f.situacao != "melhora_clinica" or not f.data_alteracao_status:
        return None
    return f.data_alteracao_status + timedelta(days=PRAZO_MELHORA_DIAS)


def _em_melhora(f: m.FilaCirurgica, d: date) -> bool:
    """Em acompanhamento de melhora clínica na data (hoje fora da fila, mas ainda sem encerramento)."""
    return f.situacao == "melhora_clinica" and f.data_entrada <= d and f.data_saida is None and (
        f.data_alteracao_status is None or f.data_alteracao_status <= d
    )


def _prazo_melhora(f: m.FilaCirurgica, d: date) -> str:
    """vencido | vencendo | no_prazo | sem_data"""
    limite = _limite_melhora(f)
    if limite is None:
        return "sem_data"
    return "vencido" if limite < d else "vencendo" if limite <= d + timedelta(days=AVISO_MELHORA_DIAS) else "no_prazo"


def _em_fila(f: m.FilaCirurgica, d: date) -> bool:
    if f.situacao == "melhora_clinica" and (f.data_alteracao_status is None or f.data_alteracao_status <= d):
        return False
    return f.data_entrada <= d and (f.data_saida is None or f.data_saida > d) and (
        f.situacao != "encerrado" or f.data_saida is not None
    )


def _espera(f: m.FilaCirurgica, d: date) -> int:
    return (d - f.data_entrada).days


def _idade(nasc: date | None, d: date) -> int | None:
    if not nasc:
        return None
    return d.year - nasc.year - ((d.month, d.day) < (nasc.month, nasc.day))


def _carregar(db: Session, filtros: Filtros) -> list[m.FilaCirurgica]:
    return list(db.scalars(filtros.aplicar(select(m.FilaCirurgica))))


def _filtrar_fila(regs: list[m.FilaCirurgica], f: Filtros) -> list[m.FilaCirurgica]:
    d = f.recorte
    out = [r for r in regs if _em_fila(r, d)]
    if f.situacao:
        out = [r for r in out if r.situacao in f.situacao]
    if f.ano_entrada:
        out = [r for r in out if r.data_entrada.year in f.ano_entrada]
    if f.espera_min is not None:
        out = [r for r in out if _espera(r, d) >= f.espera_min]
    if f.espera_max is not None:
        out = [r for r in out if _espera(r, d) <= f.espera_max]
    if f.idade_max is not None:
        out = [r for r in out if (i := _idade(r.data_nascimento, d)) is not None and i <= f.idade_max]
    return out


@router.get("/opcoes")
def opcoes(_: m.Usuario = Depends(usuario_atual), db: Session = Depends(get_db)):
    F = m.FilaCirurgica

    def dist(col):
        return [v for v in db.scalars(select(col).distinct().order_by(col)) if v]

    return {
        "especialidade": dist(F.especialidade),
        "procedimento": dist(F.procedimento),
        "prioridade": dist(F.prioridade),
        "complexidade": dist(F.complexidade),
        "sexo": dist(F.sexo),
        "ano_entrada": sorted({d.year for d in db.scalars(select(F.data_entrada))}),
    }


def _resumo_melhora(regs: list[m.FilaCirurgica], d: date) -> dict:
    prazos = Counter(_prazo_melhora(r, d) for r in regs)
    return {"total": len(regs), **{k: prazos[k] for k in ("vencido", "vencendo", "no_prazo", "sem_data")},
            "prazo_dias": PRAZO_MELHORA_DIAS, "aviso_dias": AVISO_MELHORA_DIAS}


@router.get("/resumo")
def resumo(f: Filtros = Depends(), _: m.Usuario = Depends(usuario_atual), db: Session = Depends(get_db)):
    todos = _carregar(db, f)
    d = f.recorte
    fila = _filtrar_fila(todos, f)
    esperas = [_espera(r, d) for r in fila]
    corte_antigo = d.year - 2
    sexo = Counter(r.sexo or "Não informado" for r in fila)
    menores = sum(1 for r in fila if (i := _idade(r.data_nascimento, d)) is not None and i <= 18)

    # Evolução: tamanho da fila no fim de cada um dos últimos 12 meses.
    evolucao = []
    for ano, mes in meses_ate(d, 12):
        ref = min(fim_do_mes(ano, mes), d)
        evolucao.append({"mes": f"{ano}-{mes:02d}", "total": sum(1 for r in todos if _em_fila(r, ref))})
    fluxo = defaultdict(lambda: {"entradas": 0, "saidas": 0})
    meses = {f"{a}-{mm:02d}" for a, mm in meses_ate(d, 12)}
    for r in todos:
        k = f"{r.data_entrada:%Y-%m}"
        if k in meses:
            fluxo[k]["entradas"] += 1
        if r.data_saida and (k2 := f"{r.data_saida:%Y-%m}") in meses:
            fluxo[k2]["saidas"] += 1

    por_esp = defaultdict(list)
    for r in fila:
        por_esp[r.especialidade].append(_espera(r, d))
    por_ano = Counter(r.data_entrada.year for r in fila)
    procs = Counter(r.procedimento for r in fila)
    esp_proc = defaultdict(Counter)
    for r in fila:
        esp_proc[r.procedimento][r.especialidade] += 1
    # Tempo até a cirurgia: casos operados até o recorte (da entrada à data da cirurgia).
    operados = defaultdict(list)
    for r in todos:
        if r.data_saida and r.data_saida <= d and (r.motivo_saida or "").startswith("Cirurgia realizada"):
            operados[r.especialidade].append((r.data_saida - r.data_entrada).days)
    matriz = defaultdict(Counter)
    for r in fila:
        matriz[r.especialidade][r.data_entrada.year] += 1

    return {
        "recorte": d,
        "total": len(fila),
        "pacientes": len({r.cns or r.prontuario or r.nome for r in fila}),
        "melhora_clinica": _resumo_melhora([r for r in todos if _em_melhora(r, d)], d),
        "entradas_antigas": {"ate_ano": corte_antigo,
                             "total": sum(1 for r in fila if r.data_entrada.year <= corte_antigo)},
        "sexo": dict(sexo),
        "ate_18_anos": menores,
        "mediana_espera_dias": round(median(esperas)) if esperas else None,
        "judicializados": sum(1 for r in fila if r.judicializada),
        "especialidades": len(por_esp),
        "evolucao": evolucao,
        "fluxo": [{"mes": k, **fluxo[k]} for k in sorted(meses)],
        "faixas_espera": [{"faixa": n, "min": a, "max": b, "tom": tom,
                           "total": sum(1 for e in esperas if e >= a and (b is None or e <= b))}
                          for n, a, b, tom in FAIXAS_ESPERA],
        "por_especialidade": sorted(
            [{"especialidade": k, "total": len(v), "mediana_dias": round(median(v))} for k, v in por_esp.items()],
            key=lambda x: -x["total"]),
        "por_ano_entrada": [{"ano": a, "total": por_ano[a]} for a in sorted(por_ano)],
        "matriz_especialidade_ano": {
            "anos": list(range(min(por_ano), max(por_ano) + 1)) if por_ano else [],
            "linhas": [{"especialidade": e, "valores": dict(c)} for e, c in sorted(matriz.items(), key=lambda x: -sum(x[1].values()))],
        },
        "procedimentos": [{"procedimento": p, "total": n, "especialidade": esp_proc[p].most_common(1)[0][0]}
                          for p, n in procs.most_common()],
        "tempo_ate_cirurgia": sorted(
            [{"especialidade": k, "operados": len(v), "media_dias": round(sum(v) / len(v)), "mediana_dias": round(median(v))}
             for k, v in operados.items()],
            key=lambda x: -x["media_dias"]),
        "prioridade": dict(Counter(r.prioridade or "Sem informação" for r in fila)),
    }


ORDENACOES = {
    "entrada": lambda r, d: (r.data_entrada, r.ordem_fila or 0),
    "espera": lambda r, d: (_espera(r, d), -(r.ordem_fila or 0)),
    "idade": lambda r, d: (_idade(r.data_nascimento, d) or -1, r.data_entrada),
    "especialidade": lambda r, d: (r.especialidade, r.data_entrada),
    "procedimento": lambda r, d: (r.procedimento, r.ordem_fila or 0),
    "posicao": lambda r, d: (r.ordem_fila or 10**9, r.data_entrada),
}


@router.get("/pacientes")
def pacientes(
    f: Filtros = Depends(),
    pagina_n: int = Query(1, alias="pagina", ge=1),
    por_pagina: int = Query(25, ge=5, le=10000),
    ordenar: str = Query("entrada", pattern="^(" + "|".join(ORDENACOES) + ")$"),
    desc: bool = False,
    u: m.Usuario = Depends(usuario_atual),
    db: Session = Depends(get_db),
):
    d = f.recorte
    F = m.FilaCirurgica
    # Só quem pode estar em fila na data do recorte vem do banco (o resto do filtro é feito abaixo).
    q = f.aplicar(select(F).where(F.data_entrada <= d, or_(F.data_saida.is_(None), F.data_saida > d)))
    fila = sorted(_filtrar_fila(list(db.scalars(q)), f), key=lambda r: ORDENACOES[ordenar](r, d), reverse=desc)
    por_ano = Counter(r.data_entrada.year for r in fila)
    res = pagina(fila, pagina_n, por_pagina)
    ids = [r.id for r in res["itens"]]
    obs = dict(db.execute(
        select(m.FilaObservacao.fila_id, func.count()).where(m.FilaObservacao.fila_id.in_(ids)).group_by(m.FilaObservacao.fila_id)
    ).all()) if ids else {}
    ident = ve_identificacao(u)
    prontidao = status_fila(db, ids, hoje_local())
    res["itens"] = [
        {
            "id": r.id,
            "ordem": r.ordem_fila,
            "cns": r.cns if ident else None,
            "nome": r.nome if ident else mascarar_nome(r.nome),
            "prontuario": r.prontuario if ident else None,
            "idade": _idade(r.data_nascimento, d),
            "sexo": r.sexo,
            "procedimento": r.procedimento,
            "lateralidade": r.lateralidade,
            "especialidade": r.especialidade,
            "data_entrada": r.data_entrada,
            "espera_dias": _espera(r, d),
            "cid": r.cid,
            "prioridade": r.prioridade,
            "situacao": r.situacao,
            "judicializada": r.judicializada,
            "observacoes": obs.get(r.id, 0),
            "sapc": prontidao.get(r.id),
        }
        for r in res["itens"]
    ]
    res["por_ano"] = {str(a): n for a, n in sorted(por_ano.items())}
    res["ano_antigo"] = d.year - 2
    return res


ORDENACOES_SAIDA = {
    "saida": lambda r: (r.data_saida, r.data_entrada),
    "entrada": lambda r: (r.data_entrada, r.data_saida),
    "espera": lambda r: ((r.data_saida - r.data_entrada).days, r.data_saida),
    "especialidade": lambda r: (r.especialidade, r.data_saida),
    "motivo": lambda r: (r.motivo_saida or "", r.data_saida),
}


def _operado(r: m.FilaCirurgica) -> bool:
    return (r.motivo_saida or "").startswith("Cirurgia realizada")


@router.get("/saidas")
def saidas(
    inicio: date,
    fim: date,
    f: Filtros = Depends(),
    pagina_n: int = Query(1, alias="pagina", ge=1),
    por_pagina: int = Query(25, ge=5, le=10000),
    ordenar: str = Query("saida", pattern="^(" + "|".join(ORDENACOES_SAIDA) + ")$"),
    desc: bool = True,
    u: m.Usuario = Depends(usuario_atual),
    db: Session = Depends(get_db),
):
    F = m.FilaCirurgica
    q = f.aplicar(select(F).where(F.situacao == "encerrado", F.data_saida >= inicio, F.data_saida <= fim))
    regs = list(db.scalars(q))
    if f.ano_entrada:
        regs = [r for r in regs if r.data_entrada.year in f.ano_entrada]
    operados = [r for r in regs if _operado(r)]
    tempos = [(r.data_saida - r.data_entrada).days for r in operados]

    # Meses do período, inclusive os sem saídas, para o gráfico não pular meses.
    meses, a, mm = [], inicio.year, inicio.month
    while (a, mm) <= (fim.year, fim.month):
        meses.append(f"{a}-{mm:02d}")
        a, mm = (a + 1, 1) if mm == 12 else (a, mm + 1)
    por_mes = {k: {"mes": k, "cirurgias": 0, "outros": 0, "total": 0} for k in meses}
    por_esp = defaultdict(lambda: {"saidas": 0, "cirurgias": 0, "tempos": []})
    for r in regs:
        k, op = f"{r.data_saida:%Y-%m}", _operado(r)
        if k in por_mes:
            por_mes[k]["cirurgias" if op else "outros"] += 1
            por_mes[k]["total"] += 1
        e = por_esp[r.especialidade]
        e["saidas"] += 1
        if op:
            e["cirurgias"] += 1
            e["tempos"].append((r.data_saida - r.data_entrada).days)

    ident = ve_identificacao(u)
    lista = sorted(regs, key=ORDENACOES_SAIDA[ordenar], reverse=desc)
    return {
        "inicio": inicio,
        "fim": fim,
        "total": len(regs),
        "cirurgias_realizadas": len(operados),
        "outros_encerramentos": len(regs) - len(operados),
        "tempo_medio_ate_cirurgia_dias": round(sum(tempos) / len(tempos)) if tempos else None,
        "tempo_mediano_ate_cirurgia_dias": round(median(tempos)) if tempos else None,
        "por_motivo": dict(Counter(r.motivo_saida for r in regs).most_common()),
        "por_mes": list(por_mes.values()),
        "por_especialidade": sorted(
            [{"especialidade": k, "saidas": v["saidas"], "cirurgias": v["cirurgias"],
              "media_dias": round(sum(v["tempos"]) / len(v["tempos"])) if v["tempos"] else None,
              "mediana_dias": round(median(v["tempos"])) if v["tempos"] else None}
             for k, v in por_esp.items()],
            key=lambda x: -x["saidas"]),
        "lista": pagina(
            [{"id": r.id, "nome": r.nome if ident else mascarar_nome(r.nome), "sexo": r.sexo,
              "prontuario": r.prontuario if ident else None, "especialidade": r.especialidade,
              "procedimento": r.procedimento, "data_entrada": r.data_entrada, "data_saida": r.data_saida,
              "espera_dias": (r.data_saida - r.data_entrada).days, "motivo": r.motivo_saida} for r in lista],
            pagina_n, por_pagina),
    }


@router.get("/melhora-clinica")
def melhora_clinica(f: Filtros = Depends(), u: m.Usuario = Depends(usuario_atual), db: Session = Depends(get_db)):
    """Acompanhamento do prazo de 180 dias, contado da última alteração de status no SMSRio (posição de hoje)."""
    hoje = hoje_local()
    regs = [r for r in _carregar(db, f) if _em_melhora(r, hoje)]
    if f.ano_entrada:
        regs = [r for r in regs if r.data_entrada.year in f.ano_entrada]
    regs.sort(key=lambda r: (_limite_melhora(r) or date.min, r.data_entrada))  # sem data e mais atrasados primeiro
    ids = [r.id for r in regs]
    ultima: dict[int, m.FilaObservacao] = {}
    if ids:
        for o in db.scalars(select(m.FilaObservacao).options(selectinload(m.FilaObservacao.usuario))
                            .where(m.FilaObservacao.fila_id.in_(ids)).order_by(m.FilaObservacao.criado_em)):
            ultima[o.fila_id] = o
    ident = ve_identificacao(u)
    por_esp = defaultdict(Counter)
    itens = []
    for r in regs:
        limite, prazo, o = _limite_melhora(r), _prazo_melhora(r, hoje), ultima.get(r.id)
        por_esp[r.especialidade][prazo] += 1
        por_esp[r.especialidade]["total"] += 1
        itens.append({
            "id": r.id,
            "nome": r.nome if ident else mascarar_nome(r.nome),
            "prontuario": r.prontuario if ident else None,
            "cns": r.cns if ident else None,
            "especialidade": r.especialidade,
            "procedimento": r.procedimento,
            "lateralidade": r.lateralidade,
            "medico_solicitante": r.medico_solicitante,
            "data_entrada": r.data_entrada,
            "data_status": r.data_alteracao_status,
            "limite": limite,
            "dias_no_status": (hoje - r.data_alteracao_status).days if r.data_alteracao_status else None,
            "dias_restantes": (limite - hoje).days if limite else None,
            "prazo": prazo,
            "ultima_observacao": o.texto if o else None,
            "observacao_em": o.criado_em if o else None,
            "observacao_por": o.usuario.nome if o and o.usuario else None,
        })
    return {
        **_resumo_melhora(regs, hoje),
        "sem_registro": sum(1 for i in ids if i not in ultima),
        "por_especialidade": sorted(({"especialidade": e, "total": c["total"], "vencido": c["vencido"]}
                                     for e, c in por_esp.items()), key=lambda x: (-x["vencido"], -x["total"])),
        "itens": itens,
    }


@router.get("/{fid}")
def ficha(fid: int, u: m.Usuario = Depends(usuario_atual), db: Session = Depends(get_db)):
    r = db.scalar(
        select(m.FilaCirurgica).where(m.FilaCirurgica.id == fid)
        .options(selectinload(m.FilaCirurgica.observacoes).selectinload(m.FilaObservacao.usuario))
    )
    if not r:
        raise HTTPException(404, "Registro não encontrado.")
    ident = ve_identificacao(u)
    hoje = hoje_local()
    historico = db.scalars(select(m.FilaStatusHistorico).where(m.FilaStatusHistorico.fila_id == fid)
                           .order_by(m.FilaStatusHistorico.registrado_em)).all()
    resposta = {
        "id": r.id,
        "nome": r.nome if ident else mascarar_nome(r.nome),
        "cns": r.cns if ident else None,
        "prontuario": r.prontuario if ident else None,
        "telefones": r.telefones if ident else None,
        "municipio": r.municipio,
        "bairro": r.bairro if ident else None,
        "idade": _idade(r.data_nascimento, hoje),
        "sexo": r.sexo,
        "especialidade": r.especialidade,
        "procedimento": r.procedimento,
        "cod_procedimento": r.cod_procedimento,
        "lateralidade": r.lateralidade,
        "cid": r.cid,
        "cid_descricao": r.cid_descricao,
        "prioridade": r.prioridade,
        "complexidade": r.complexidade,
        "risco_cirurgico": r.risco_cirurgico,
        "judicializada": r.judicializada,
        "regulacao": r.regulacao,
        "codigo_regulacao": r.codigo_regulacao,
        "medico_solicitante": r.medico_solicitante,
        "data_entrada": r.data_entrada,
        "ordem_fila": r.ordem_fila,
        "status": r.status_origem,
        "situacao": r.situacao,
        "melhora_limite": _limite_melhora(r),
        "melhora_prazo": _prazo_melhora(r, hoje) if r.situacao == "melhora_clinica" else None,
        "motivo_saida": r.motivo_saida,
        "data_saida": r.data_saida,
        "espera_dias": ((r.data_saida or hoje) - r.data_entrada).days,
        "presente_ultima_importacao": r.presente_ultima_importacao,
        "historico": [{"de": h.status_anterior, "para": h.status_novo, "data": h.data_alteracao,
                       "registrado_em": h.registrado_em} for h in historico],
        "observacoes": [{"id": o.id, "texto": o.texto, "autor": o.usuario.nome if o.usuario else None,
                         "criado_em": o.criado_em} for o in r.observacoes],
    }
    if ident:  # LGPD: registra quem abriu a ficha identificada
        db.add(m.Auditoria(usuario_id=u.id, acao="ficha_fila_consultada", entidade="fila_cirurgica",
                           entidade_id=str(fid)))
        db.commit()
    return resposta


@router.post("/{fid}/observacoes", status_code=201)
def observar(fid: int, dados: ObservacaoCriar, u: m.Usuario = Depends(exigir(*m.PERFIS_OBSERVACAO)),
             db: Session = Depends(get_db)):
    if not db.get(m.FilaCirurgica, fid):
        raise HTTPException(404, "Registro não encontrado.")
    o = m.FilaObservacao(fila_id=fid, texto=dados.texto.strip(), usuario_id=u.id)
    db.add(o)
    db.flush()
    db.add(m.Auditoria(usuario_id=u.id, acao="observacao_fila", entidade="fila_cirurgica", entidade_id=str(fid)))
    db.commit()
    return {"id": o.id, "texto": o.texto, "autor": u.nome, "criado_em": o.criado_em}
