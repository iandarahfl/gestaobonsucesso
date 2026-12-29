"""SAPC (Serviço de Acompanhamento de Pacientes Cirúrgicos): prontidão dos pacientes em fila.

Três grupos de itens por paciente: risco cirúrgico, exames e consultas pré-operatórias. Um grupo está
completo quando todos os seus itens estão realizados e dentro da validade (ou "não se aplica"). Com os
três completos, o paciente está pronto para operar.
- Risco e consultas: todo item ativo do catálogo vale para todos os pacientes.
- Exames: o SAPC inclui, paciente a paciente, os exames que cada um precisa.
"""

from collections import Counter, defaultdict
from datetime import date, timedelta

from fastapi import APIRouter, Depends, HTTPException, Query
from pydantic import BaseModel, Field
from sqlalchemy import or_, select
from sqlalchemy.orm import Session, selectinload

from .. import models as m
from ..db import get_db
from ..deps import exigir, mascarar_nome, usuario_atual, ve_identificacao
from .util import mediana, pagina
from ..relogio import hoje as hoje_local

router = APIRouter(prefix="/api/sapc", tags=["sapc"])

G, S = m.SapcGrupo, m.SapcSituacao
GRUPOS = [(G.RISCO.value, "Risco cirúrgico"), (G.EXAME.value, "Exames PO"), (G.CONSULTA.value, "Consultas PO")]
VALIDADES = [90, 120, 150, 180]
AVISO_DIAS = 15
ITENS_INICIAIS = [(G.RISCO, "Risco cirúrgico", 1), (G.CONSULTA, "Consultas PO", 1), (G.EXAME, "USG", 1),
                  (G.EXAME, "Sangue", 2), (G.EXAME, "ECG", 3), (G.EXAME, "TC", 4), (G.EXAME, "RM", 5)]

marcar = exigir(*m.PERFIS_SAPC)
admin = exigir(m.Perfil.SUPERADMIN)


def _catalogo(db: Session, so_ativos: bool = False) -> list[m.SapcCatalogo]:
    itens = list(db.scalars(select(m.SapcCatalogo).order_by(m.SapcCatalogo.grupo, m.SapcCatalogo.ordem, m.SapcCatalogo.nome)))
    if not itens:  # banco novo sem a carga da migração (ex.: testes)
        for g, n, o in ITENS_INICIAIS:
            db.add(m.SapcCatalogo(grupo=g.value, nome=n, ordem=o, validade_dias=180, ativo=True))
        db.commit()
        return _catalogo(db, so_ativos)
    return [c for c in itens if c.ativo] if so_ativos else itens


def _vence_em(it: m.SapcItem) -> date | None:
    if it.situacao != S.REALIZADO.value or not it.data_realizacao:
        return None
    return it.data_realizacao + timedelta(days=it.validade_dias or it.catalogo.validade_dias or 180)


def _estado(it: m.SapcItem | None, hoje: date) -> str:
    """pendente | agendado | realizado | vencendo | vencido | nao_se_aplica"""
    if it is None:
        return S.PENDENTE.value
    if it.situacao == S.REALIZADO.value:
        v = _vence_em(it)
        if v and v < hoje:
            return "vencido"
        if v and v <= hoje + timedelta(days=AVISO_DIAS):
            return "vencendo"
    return it.situacao


OK = {"realizado", "vencendo", S.NAO_SE_APLICA.value}


def _grupos(fila_id: int, itens: dict[int, list[m.SapcItem]], cat: list[m.SapcCatalogo], hoje: date) -> dict:
    """Situação dos três grupos de um paciente."""
    meus = {i.catalogo_id: i for i in itens.get(fila_id, [])}
    out = {}
    for g, rotulo in GRUPOS:
        if g == G.EXAME.value:
            linhas = [(i.catalogo, i) for i in meus.values() if i.catalogo.grupo == g]
        else:
            linhas = [(c, meus.get(c.id)) for c in cat if c.grupo == g and c.ativo]
        estados = [_estado(i, hoje) for _, i in linhas]
        feitos = sum(e in OK for e in estados)
        completo = bool(linhas) and feitos == len(linhas)
        vencendo = [c.nome for (c, _), e in zip(linhas, estados) if e == "vencendo"]
        vencidos = [c.nome for (c, _), e in zip(linhas, estados) if e == "vencido"]
        faltam = [c.nome for (c, _), e in zip(linhas, estados) if e not in OK]
        out[g] = {"rotulo": rotulo, "completo": completo, "feitos": feitos, "total": len(linhas),
                  "faltam": faltam, "vencendo": vencendo, "vencidos": vencidos}
    return out


def _fila_atual(db: Session, hoje: date, especialidade: list[str] | None = None, busca: str | None = None):
    F = m.FilaCirurgica
    q = select(F).where(F.situacao != "encerrado", F.data_entrada <= hoje, or_(F.data_saida.is_(None), F.data_saida > hoje))
    if especialidade:
        q = q.where(F.especialidade.in_(especialidade))
    if busca:
        b = f"%{busca.strip()}%"
        q = q.where(or_(F.nome.ilike(b), F.cns.ilike(b), F.prontuario.ilike(b), F.procedimento.ilike(b)))
    return list(db.scalars(q))


def _itens_por_fila(db: Session, ids: list[int]) -> dict[int, list[m.SapcItem]]:
    out: dict[int, list[m.SapcItem]] = defaultdict(list)
    if ids:
        for i in db.scalars(select(m.SapcItem).options(selectinload(m.SapcItem.catalogo)).where(m.SapcItem.fila_id.in_(ids))):
            out[i.fila_id].append(i)
    return out


def _classe(gr: dict, tem_itens: bool) -> str:
    if all(g["completo"] for g in gr.values()):
        return "pronto"
    return "preparo" if tem_itens else "sem_inicio"


def status_fila(db: Session, ids: list[int], hoje: date | None = None) -> dict[int, dict]:
    """Checks de prontidão para uma lista de solicitações (usado também pela lista Pacientes em fila)."""
    hoje = hoje or hoje_local()
    cat = _catalogo(db)
    itens = _itens_por_fila(db, ids)
    out = {}
    for fid in ids:
        gr = _grupos(fid, itens, cat, hoje)
        out[fid] = {"grupos": {k: {"completo": v["completo"], "feitos": v["feitos"], "total": v["total"],
                                   "alerta": bool(v["vencendo"] or v["vencidos"])} for k, v in gr.items()},
                    "classe": _classe(gr, bool(itens.get(fid)))}
    return out


def _quando_pronto(itens: list[m.SapcItem]) -> date | None:
    datas = [i.data_realizacao or i.atualizado_em.date() for i in itens if i.situacao in (S.REALIZADO.value, S.NAO_SE_APLICA.value)]
    return max(datas) if datas else None


# ------------------------------------------------------------------------------------------ painel


@router.get("/resumo")
def resumo(especialidade: list[str] = Query(default=[]), _: m.Usuario = Depends(usuario_atual),
           db: Session = Depends(get_db)):
    hoje = hoje_local()
    fila = _fila_atual(db, hoje, especialidade)
    cat = _catalogo(db)
    itens = _itens_por_fila(db, [f.id for f in fila])
    classes, por_esp = Counter(), defaultdict(Counter)
    faltam_grupo, exames_pend, alertas = Counter(), Counter(), Counter()
    dias_ate_pronto = []
    for f in fila:
        gr = _grupos(f.id, itens, cat, hoje)
        c = _classe(gr, bool(itens.get(f.id)))
        classes[c] += 1
        por_esp[f.especialidade][c] += 1
        por_esp[f.especialidade]["total"] += 1
        for g, v in gr.items():
            if not v["completo"]:
                faltam_grupo[g] += 1
            alertas["vencendo"] += len(v["vencendo"])
            alertas["vencidos"] += len(v["vencidos"])
        for i in itens.get(f.id, []):
            if i.catalogo.grupo == G.EXAME.value and _estado(i, hoje) not in OK:
                exames_pend[i.catalogo.nome] += 1
        if c == "pronto" and (q := _quando_pronto(itens.get(f.id, []))):
            dias_ate_pronto.append((q - f.data_entrada).days)
    total = len(fila)
    return {
        "hoje": hoje,
        "em_fila": total,
        "prontos": classes["pronto"],
        "em_preparo": classes["preparo"],
        "sem_inicio": classes["sem_inicio"],
        "pct_prontos": round(100 * classes["pronto"] / total, 1) if total else None,
        "mediana_dias_ate_pronto": mediana(dias_ate_pronto),
        "pendencias": [{"grupo": g, "rotulo": r, "pacientes": faltam_grupo[g]} for g, r in GRUPOS],
        "exames_pendentes": [{"exame": k, "pacientes": v} for k, v in exames_pend.most_common()],
        "itens_vencendo": alertas["vencendo"],
        "itens_vencidos": alertas["vencidos"],
        "aviso_dias": AVISO_DIAS,
        "especialidades": sorted(
            ({"especialidade": e, "total": c["total"], "prontos": c["pronto"], "em_preparo": c["preparo"],
              "sem_inicio": c["sem_inicio"], "pct_prontos": round(100 * c["pronto"] / c["total"], 1)}
             for e, c in por_esp.items()), key=lambda x: -x["total"]),
    }


ORDENS = {
    "ordem": lambda r: (r["ordem"] is None, r["ordem"] or 0, r["data_entrada"]),
    "entrada": lambda r: r["data_entrada"],
    "espera": lambda r: r["espera_dias"],
    "especialidade": lambda r: (r["especialidade"], r["data_entrada"]),
    "pronto_desde": lambda r: (r["pronto_desde"] is None, r["pronto_desde"] or date.min),
    "faltam": lambda r: (r["n_faltam"], r["data_entrada"]),
}


@router.get("/pacientes")
def pacientes(
    lista: str = Query("prontos", pattern="^(prontos|preparo|sem_inicio|todos)$"),
    especialidade: list[str] = Query(default=[]),
    busca: str | None = None,
    alerta: bool = False,
    pagina_n: int = Query(1, alias="pagina", ge=1),
    por_pagina: int = Query(25, ge=5, le=10000),
    ordenar: str = Query("ordem", pattern="^(" + "|".join(ORDENS) + ")$"),
    desc: bool = False,
    u: m.Usuario = Depends(usuario_atual),
    db: Session = Depends(get_db),
):
    hoje = hoje_local()
    fila = _fila_atual(db, hoje, especialidade, busca)
    cat = _catalogo(db)
    itens = _itens_por_fila(db, [f.id for f in fila])
    ident = ve_identificacao(u)
    linhas = []
    for f in fila:
        gr = _grupos(f.id, itens, cat, hoje)
        c = _classe(gr, bool(itens.get(f.id)))
        if lista != "todos" and c != {"prontos": "pronto"}.get(lista, lista):
            continue
        tem_alerta = any(v["vencendo"] or v["vencidos"] for v in gr.values())
        if alerta and not tem_alerta:
            continue
        faltam = [n for v in gr.values() for n in v["faltam"]]
        pronto_desde = _quando_pronto(itens.get(f.id, [])) if c == "pronto" else None
        linhas.append({
            "id": f.id, "ordem": f.ordem_fila, "nome": f.nome if ident else mascarar_nome(f.nome),
            "prontuario": f.prontuario if ident else None, "procedimento": f.procedimento,
            "especialidade": f.especialidade, "data_entrada": f.data_entrada, "espera_dias": (hoje - f.data_entrada).days,
            "prioridade": f.prioridade, "judicializada": f.judicializada, "classe": c,
            "grupos": {k: {"completo": v["completo"], "feitos": v["feitos"], "total": v["total"],
                           "alerta": bool(v["vencendo"] or v["vencidos"])} for k, v in gr.items()},
            "faltam": faltam, "n_faltam": len(faltam),
            "vencendo": [n for v in gr.values() for n in v["vencendo"]],
            "vencidos": [n for v in gr.values() for n in v["vencidos"]],
            "pronto_desde": pronto_desde,
            "dias_pronto": (hoje - pronto_desde).days if pronto_desde else None,
        })
    linhas.sort(key=ORDENS[ordenar], reverse=desc)
    return pagina(linhas, pagina_n, por_pagina)


# ---------------------------------------------------------------------------------- ficha do paciente


def _item_out(c: m.SapcCatalogo, i: m.SapcItem | None, hoje: date) -> dict:
    return {
        "catalogo_id": c.id, "grupo": c.grupo, "nome": c.nome, "registrado": i is not None,
        "situacao": i.situacao if i else S.PENDENTE.value, "estado": _estado(i, hoje),
        "data_agendada": i.data_agendada if i else None, "data_realizacao": i.data_realizacao if i else None,
        "validade_dias": (i.validade_dias if i and i.validade_dias else c.validade_dias),
        "vence_em": _vence_em(i) if i else None, "observacao": i.observacao if i else None,
        "atualizado_em": i.atualizado_em if i else None,
        "atualizado_por": i.atualizado_por.nome if i and i.atualizado_por else None,
    }


@router.get("/paciente/{fid}")
def ficha(fid: int, u: m.Usuario = Depends(usuario_atual), db: Session = Depends(get_db)):
    f = db.get(m.FilaCirurgica, fid)
    if not f:
        raise HTTPException(404, "Solicitação não encontrada.")
    hoje = hoje_local()
    cat = _catalogo(db)
    meus = {i.catalogo_id: i for i in _itens_por_fila(db, [fid]).get(fid, [])}
    ident = ve_identificacao(u)
    grupos = []
    for g, rotulo in GRUPOS:
        if g == G.EXAME.value:
            linhas = [_item_out(i.catalogo, i, hoje) for i in sorted(meus.values(), key=lambda i: (i.catalogo.ordem, i.catalogo.nome))
                      if i.catalogo.grupo == g]
        else:
            linhas = [_item_out(c, meus.get(c.id), hoje) for c in cat if c.grupo == g and (c.ativo or c.id in meus)]
        grupos.append({"grupo": g, "rotulo": rotulo, "itens": linhas})
    gr = _grupos(fid, {fid: list(meus.values())}, cat, hoje)
    hist = db.scalars(select(m.SapcHistorico).options(selectinload(m.SapcHistorico.usuario))
                      .where(m.SapcHistorico.fila_id == fid).order_by(m.SapcHistorico.criado_em.desc()).limit(100)).all()
    return {
        "paciente": {"id": f.id, "nome": f.nome if ident else mascarar_nome(f.nome),
                     "prontuario": f.prontuario if ident else None, "procedimento": f.procedimento,
                     "especialidade": f.especialidade, "data_entrada": f.data_entrada, "ordem": f.ordem_fila,
                     "situacao": f.situacao, "risco_smsrio": f.risco_cirurgico,
                     "data_risco_smsrio": f.data_risco_cirurgico},
        "classe": _classe(gr, bool(meus)),
        "resumo": {k: {"completo": v["completo"], "feitos": v["feitos"], "total": v["total"]} for k, v in gr.items()},
        "grupos": grupos,
        "exames_disponiveis": [{"id": c.id, "nome": c.nome, "validade_dias": c.validade_dias} for c in cat
                               if c.grupo == G.EXAME.value and c.ativo and c.id not in meus],
        "validades": VALIDADES,
        "historico": [{"em": h.criado_em, "item": h.item_nome, "acao": h.acao, "de": h.situacao_anterior,
                       "para": h.situacao_nova, "detalhe": h.detalhe, "por": h.usuario.nome if h.usuario else None}
                      for h in hist],
    }


class ItemSalvar(BaseModel):
    catalogo_id: int
    situacao: m.SapcSituacao
    data_agendada: date | None = None
    data_realizacao: date | None = None
    validade_dias: int | None = Field(None, ge=1, le=180)
    observacao: str | None = Field(None, max_length=300)


def _salvar(db: Session, fid: int, d: ItemSalvar, u: m.Usuario) -> m.SapcItem:
    c = db.get(m.SapcCatalogo, d.catalogo_id)
    if not c:
        raise HTTPException(404, "Item do catálogo não encontrado.")
    hoje = hoje_local()
    if d.situacao == S.REALIZADO and not d.data_realizacao:
        d.data_realizacao = hoje
    if d.data_realizacao and d.data_realizacao > hoje:
        raise HTTPException(422, "A data de realização não pode ser no futuro.")
    if d.situacao == S.AGENDADO and not d.data_agendada:
        raise HTTPException(422, "Informe a data agendada.")
    it = db.scalar(select(m.SapcItem).where(m.SapcItem.fila_id == fid, m.SapcItem.catalogo_id == c.id))
    novo = it is None
    anterior = None if novo else it.situacao
    if novo:
        it = m.SapcItem(fila_id=fid, catalogo_id=c.id)
        db.add(it)
    it.situacao = d.situacao.value
    it.data_agendada = d.data_agendada if d.situacao == S.AGENDADO else None
    it.data_realizacao = d.data_realizacao if d.situacao == S.REALIZADO else None
    it.validade_dias = (d.validade_dias or c.validade_dias) if d.situacao == S.REALIZADO else None
    it.observacao = (d.observacao or "").strip() or None
    it.atualizado_por_id = u.id
    detalhe = []
    if it.data_realizacao:
        detalhe.append(f"realizado em {it.data_realizacao:%d/%m/%Y}, validade {it.validade_dias} dias")
    if it.data_agendada:
        detalhe.append(f"agendado para {it.data_agendada:%d/%m/%Y}")
    db.add(m.SapcHistorico(fila_id=fid, item_nome=c.nome, acao="incluido" if novo else "alterado",
                           situacao_anterior=anterior, situacao_nova=it.situacao, detalhe="; ".join(detalhe) or None,
                           usuario_id=u.id))
    return it


@router.put("/paciente/{fid}/item")
def salvar_item(fid: int, d: ItemSalvar, u: m.Usuario = Depends(marcar), db: Session = Depends(get_db)):
    if not db.get(m.FilaCirurgica, fid):
        raise HTTPException(404, "Solicitação não encontrada.")
    _salvar(db, fid, d, u)
    db.commit()
    return ficha(fid, u, db)


@router.delete("/paciente/{fid}/item/{cid}")
def remover_item(fid: int, cid: int, u: m.Usuario = Depends(marcar), db: Session = Depends(get_db)):
    it = db.scalar(select(m.SapcItem).options(selectinload(m.SapcItem.catalogo))
                   .where(m.SapcItem.fila_id == fid, m.SapcItem.catalogo_id == cid))
    if not it:
        raise HTTPException(404, "Item não registrado para este paciente.")
    db.add(m.SapcHistorico(fila_id=fid, item_nome=it.catalogo.nome, acao="removido",
                           situacao_anterior=it.situacao, usuario_id=u.id))
    db.delete(it)
    db.commit()
    return ficha(fid, u, db)


# --------------------------------------------------------------------------------- controle de exames


@router.get("/exames")
def exames(
    situacao: list[str] = Query(default=[]),
    exame: list[int] = Query(default=[]),
    especialidade: list[str] = Query(default=[]),
    busca: str | None = None,
    pagina_n: int = Query(1, alias="pagina", ge=1),
    por_pagina: int = Query(50, ge=5, le=10000),
    u: m.Usuario = Depends(usuario_atual),
    db: Session = Depends(get_db),
):
    """Todos os exames registrados dos pacientes em fila, para o SAPC acompanhar e marcar em lote."""
    hoje = hoje_local()
    fila = {f.id: f for f in _fila_atual(db, hoje, especialidade, busca)}
    q = (select(m.SapcItem).join(m.SapcCatalogo).options(selectinload(m.SapcItem.catalogo), selectinload(m.SapcItem.atualizado_por))
         .where(m.SapcCatalogo.grupo == G.EXAME.value, m.SapcItem.fila_id.in_(list(fila))))
    if exame:
        q = q.where(m.SapcItem.catalogo_id.in_(exame))
    ident = ve_identificacao(u)
    linhas = []
    for i in db.scalars(q):
        e = _estado(i, hoje)
        if situacao and e not in situacao:
            continue
        f = fila[i.fila_id]
        linhas.append({"fila_id": f.id, "catalogo_id": i.catalogo_id, "exame": i.catalogo.nome, "estado": e,
                       "nome": f.nome if ident else mascarar_nome(f.nome), "prontuario": f.prontuario if ident else None,
                       "especialidade": f.especialidade, "procedimento": f.procedimento, "ordem": f.ordem_fila,
                       "data_agendada": i.data_agendada, "data_realizacao": i.data_realizacao, "vence_em": _vence_em(i),
                       "observacao": i.observacao, "atualizado_em": i.atualizado_em,
                       "atualizado_por": i.atualizado_por.nome if i.atualizado_por else None})
    prio = {"vencido": 0, "pendente": 1, "agendado": 2, "vencendo": 3, "realizado": 4, "nao_se_aplica": 5}
    linhas.sort(key=lambda r: (prio.get(r["estado"], 9), r["data_agendada"] or date.max, r["ordem"] or 10**9))
    res = pagina(linhas, pagina_n, por_pagina)
    res["contagem"] = dict(Counter(r["estado"] for r in linhas))
    return res


class Lote(BaseModel):
    itens: list[tuple[int, int]] = Field(..., min_length=1, max_length=500)  # (fila_id, catalogo_id)
    situacao: m.SapcSituacao = m.SapcSituacao.REALIZADO
    data: date | None = None
    validade_dias: int | None = Field(None, ge=1, le=180)


@router.post("/exames/lote")
def lote(d: Lote, u: m.Usuario = Depends(marcar), db: Session = Depends(get_db)):
    for fid, cid in d.itens:
        if not db.get(m.FilaCirurgica, fid):
            continue
        _salvar(db, fid, ItemSalvar(catalogo_id=cid, situacao=d.situacao,
                                    data_realizacao=d.data if d.situacao == S.REALIZADO else None,
                                    data_agendada=d.data if d.situacao == S.AGENDADO else None,
                                    validade_dias=d.validade_dias), u)
    db.commit()
    return {"atualizados": len(d.itens)}


# ------------------------------------------------------------------------------------------ catálogo


class CatalogoSalvar(BaseModel):
    grupo: m.SapcGrupo
    nome: str = Field(..., min_length=1, max_length=80)
    validade_dias: int = Field(180, ge=1, le=180)
    ordem: int = 0
    ativo: bool = True


def _cat_out(c: m.SapcCatalogo) -> dict:
    return {"id": c.id, "grupo": c.grupo, "nome": c.nome, "validade_dias": c.validade_dias, "ordem": c.ordem, "ativo": c.ativo}


@router.get("/catalogo")
def catalogo(_: m.Usuario = Depends(usuario_atual), db: Session = Depends(get_db)):
    return {"itens": [_cat_out(c) for c in _catalogo(db)], "grupos": [{"grupo": g, "rotulo": r} for g, r in GRUPOS],
            "validades": VALIDADES}


@router.post("/catalogo", status_code=201)
def criar_catalogo(d: CatalogoSalvar, u: m.Usuario = Depends(admin), db: Session = Depends(get_db)):
    nome = d.nome.strip()
    if db.scalar(select(m.SapcCatalogo).where(m.SapcCatalogo.grupo == d.grupo.value, m.SapcCatalogo.nome.ilike(nome))):
        raise HTTPException(409, "Já existe um item com esse nome neste grupo.")
    c = m.SapcCatalogo(grupo=d.grupo.value, nome=nome, validade_dias=d.validade_dias, ordem=d.ordem, ativo=d.ativo)
    db.add(c)
    db.add(m.Auditoria(usuario_id=u.id, acao="sapc_catalogo", entidade="sapc_catalogo", detalhes={"novo": nome}))
    db.commit()
    return _cat_out(c)


@router.put("/catalogo/{cid}")
def editar_catalogo(cid: int, d: CatalogoSalvar, u: m.Usuario = Depends(admin), db: Session = Depends(get_db)):
    c = db.get(m.SapcCatalogo, cid)
    if not c:
        raise HTTPException(404, "Item não encontrado.")
    nome = d.nome.strip()
    outro = db.scalar(select(m.SapcCatalogo).where(m.SapcCatalogo.grupo == c.grupo, m.SapcCatalogo.nome.ilike(nome),
                                                   m.SapcCatalogo.id != cid))
    if outro:
        raise HTTPException(409, "Já existe um item com esse nome neste grupo.")
    # O grupo não muda depois de criado: os registros dos pacientes dependem dele.
    c.nome, c.validade_dias, c.ordem, c.ativo = nome, d.validade_dias, d.ordem, d.ativo
    db.add(m.Auditoria(usuario_id=u.id, acao="sapc_catalogo", entidade="sapc_catalogo", entidade_id=str(cid),
                       detalhes={"nome": nome, "ativo": d.ativo}))
    db.commit()
    return _cat_out(c)
