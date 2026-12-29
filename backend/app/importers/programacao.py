"""Programação de internação do SAPC e conferência automática com o e-SUS.

Duas planilhas do Google Sheets, baixadas como .xlsx:
- Programação de internação: uma aba por dia do mês ("01" a "31"), cabeçalho na 7ª linha
  (DATA, PERFIL, PRONTUÁRIO, REGULAÇÃO, FILA CIRÚRGICA, DATA DA INSERÇÃO, NOME DO PACIENTE, S I A,
  MAPA CIRÚRGICO, IDADE, SEXO, CLÍNICA, MÉDICO, PROCEDIMENTO, PROVÁVEL ALTA, LEITO) e rodapé
  "QUANTITATIVO" por perfil. Depois do LEITO podem vir colunas sem título ("CANCELADA", reservas).
- Controle de transferências, aba "Internações eletivas": a conferência manual do mês (clínica de
  internação, Enf/Leito, "não internado", "leito virtual" e observações).

A conferência liga programação e internação pelo prontuário: internou quem tem internação no e-SUS
entre 1 dia antes e 3 dias depois da data programada (decisão da usuária em 2026-12-28).
"""

from __future__ import annotations

import io
import re
from collections import Counter, defaultdict
from datetime import date, timedelta

import pandas as pd
from sqlalchemy import delete, func, select
from sqlalchemy.orm import Session

from .. import models as m
from .leitura import codigo, data, norm, texto
from .tipos import ErroImportacao, Resultado
from ..relogio import hoje as hoje_local

JANELA_ANTES, JANELA_DEPOIS = 1, 3
ABA_CONTROLE = "INTERNACOES ELETIVAS"

MOTIVOS_NAO_INTERNACAO = [
    "Paciente não compareceu",
    "Sem leito disponível (aguardando alta)",
    "Falta de anestesista",
    "Falta de cirurgião",
    "Equipamento inoperante",
    "Falta de material ou insumo",
    "Sem condição clínica no dia",
    "Risco cirúrgico ou exames incompletos",
    "Paciente desistiu ou recusou",
    "Cirurgia remarcada",
    "Internou como leito virtual (hospital-dia)",
    "Outro (descrever na observação)",
]


# ------------------------------------------------------------------ normalizações


def chave_prontuario(v: object) -> str | None:
    s = codigo(v)
    if not s:
        return None
    s = re.sub(r"\D", "", s).lstrip("0")
    return s or None


def normalizar_leito(v: object) -> str | None:
    """'222/01', '152.04', '131 07', '146//5' -> '222/01'."""
    s = texto(v)
    if not s:
        return None
    r = re.match(r"\s*(\d{3})\s*[/.\s\\-]+\s*(\d{1,2})(?!\d)", s)
    return f"{r[1]}/{int(r[2]):02d}" if r else None


def _so_asteriscos(v: object) -> bool:
    """Leito marcado como "não necessita leito": "***" (Google Sheets), "XXX" (planilhas em Excel até set/2026) ou por extenso."""
    s = norm(v)
    if not s:
        return False
    return s.startswith("*") or bool(re.fullmatch(r"X{2,}", s)) or (s.startswith("NAO") and ("NECESS" in s or "PRECISA" in s))


def normalizar_regulacao(v: object) -> str:
    s = norm(v)
    if not s or s in {"NONE", "X", "XX", "XXX", "-"} or s.startswith("SEM I"):
        return "SEM INFORMAÇÃO"
    if s.startswith("SISREG"):
        return "SISREG"
    if s == "SER" or s.startswith("SER "):
        return "SER"
    if s.startswith("TRATAMENTO"):
        return "TRATAMENTO CLÍNICO"
    if s.startswith("EMERG") or s.startswith("EMRG") or s.startswith("EMEG"):
        return "EMERGÊNCIA"
    return s[:30]


def tipo_por_regulacao(reg: str) -> str:
    if reg.startswith("TRATAMENTO"):
        return m.ProgTipo.TRATAMENTO_CLINICO.value
    if reg.startswith("EMERG"):
        return m.ProgTipo.EMERGENCIA.value
    return m.ProgTipo.ELETIVA.value


def _inteiro(v: object) -> int | None:
    s = codigo(v)
    return int(s) if s and re.fullmatch(r"\d+", s) else None


def _idade(v: object) -> str | None:
    s = codigo(v)
    if not s:
        return None
    return f"{s} anos" if re.fullmatch(r"\d+", s) else s[:20]


# ------------------------------------------------------------------ leitura do .xlsx


def dia_da_aba(nome: object) -> int | None:
    """Dia do mês pelo nome da aba: "05" (Google Sheets) ou "05-01", "05.01", "05-01-2026" (planilhas antigas em Excel)."""
    r = re.fullmatch(r"\s*(\d{1,2})(?:\s*[-./_ ]\s*\d{1,2}(?:\s*[-./_ ]\s*\d{2,4})?)?\s*", str(nome))
    return int(r[1]) if r and 1 <= int(r[1]) <= 31 else None


def ler_planilha_sapc(conteudo: bytes) -> tuple[m.TipoImportacao, dict[str, pd.DataFrame]] | None:
    """Reconhece as planilhas do SAPC (várias abas). Devolve None se o arquivo não for uma delas."""
    if not conteudo[:2] == b"PK":
        return None
    try:
        abas = pd.read_excel(io.BytesIO(conteudo), sheet_name=None, header=None, dtype=str)
    except Exception:  # pragma: no cover - arquivo corrompido cai no leitor padrão
        return None
    for nome, df in abas.items():
        if norm(nome) == ABA_CONTROLE:
            return m.TipoImportacao.CONTROLE_ELETIVAS, {nome: df}
    dias = {n: df for n, df in abas.items() if dia_da_aba(n)}
    if dias and any(_cabecalho_programacao(df) is not None for df in dias.values()):
        return m.TipoImportacao.PROGRAMACAO, dias
    return None


def _cabecalho_programacao(df: pd.DataFrame) -> int | None:
    for i in range(min(15, len(df))):
        vals = {norm(v) for v in df.iloc[i].tolist()}
        if {"PRONTUARIO", "PERFIL", "REGULACAO"}.issubset(vals) and any(v.startswith("MAPA CIR") for v in vals):
            return i
    return None


def _indices(cab: list[str]) -> dict[str, int]:
    """Posição de cada coluna pelo começo do nome (a planilha tem grafias variadas, ex. 'FILA CIRÚGICA')."""
    prefixos = {
        "data": "DATA", "perfil": "PERFIL", "prontuario": "PRONT", "regulacao": "REGULA", "fila": "FILA CIR",
        "insercao": "DATA DA INSER", "nome": "NOME", "mapa": "MAPA CIR", "idade": "IDADE", "sexo": "SEXO",
        "clinica": "CLINICA", "medico": "MEDICO", "procedimento": "PROCED", "alta": "PROVAVEL ALTA", "leito": "LEITO",
    }
    out: dict[str, int] = {}
    for j, c in enumerate(cab):
        for k, p in prefixos.items():
            if k not in out and (c == p if k in {"data", "perfil", "sexo", "leito", "idade"} else c.startswith(p)):
                out[k] = j
                break
    return out


# ------------------------------------------------------------------ importação da programação


def _vincular_fila(db: Session, chaves: set[str]) -> dict[str, int]:
    """Prontuário -> solicitação da fila (prefere quem está na última importação e a entrada mais recente)."""
    if not chaves:
        return {}
    melhor: dict[str, tuple] = {}
    for f in db.scalars(select(m.FilaCirurgica).where(m.FilaCirurgica.prontuario.is_not(None))):
        k = chave_prontuario(f.prontuario)
        if k in chaves:
            nota = (bool(f.presente_ultima_importacao), f.data_entrada or date.min)
            if k not in melhor or nota > melhor[k][0]:
                melhor[k] = (nota, f.id)
    return {k: v[1] for k, v in melhor.items()}


def importar_programacao(db: Session, abas: dict[str, pd.DataFrame], imp: m.Importacao) -> Resultado:
    r = Resultado()
    linhas: list[dict] = []
    datas_vistas: Counter = Counter()
    for nome_aba, df in abas.items():
        hi = _cabecalho_programacao(df)
        if hi is None:
            continue
        idx = _indices([norm(v) for v in df.iloc[hi].tolist()])
        ultima = idx.get("leito", df.shape[1] - 1)
        for _, row in df.iloc[hi + 1:].iterrows():
            vals = row.tolist()
            g = lambda k: vals[idx[k]] if k in idx and idx[k] < len(vals) else None  # noqa: E731
            if norm(g("data")).startswith("QUANTITATIVO"):
                break
            pront = chave_prontuario(g("prontuario"))
            if not pront:
                continue
            r.linhas_lidas += 1
            d = data(g("data"))
            if d:
                datas_vistas[(d.year, d.month)] += 1
            extras = [texto(v) for v in vals[ultima + 1:] if texto(v)]
            leito_txt = texto(g("leito"))
            reg = normalizar_regulacao(g("regulacao"))
            fila_txt = norm(g("fila"))
            linhas.append(dict(
                aba=str(nome_aba).strip(), data=d, prontuario=codigo(g("prontuario")), prontuario_chave=pront,
                perfil=(texto(g("perfil")) or "")[:30] or None, regulacao=reg, tipo=tipo_por_regulacao(reg),
                posicao_fila=_inteiro(g("fila")) if fila_txt != "NAO SE APLICA" else None,
                data_insercao_fila=data(g("insercao")), nome=(texto(g("nome")) or "")[:200] or None,
                data_cirurgia=data(g("mapa")), idade=_idade(g("idade")), sexo=(texto(g("sexo")) or "")[:10] or None,
                clinica=(texto(g("clinica")) or "")[:80] or None, medico=(texto(g("medico")) or "")[:120] or None,
                procedimento=(texto(g("procedimento")) or "")[:300] or None, provavel_alta=data(g("alta")),
                leito_programado=normalizar_leito(leito_txt), leito_texto=(leito_txt or "")[:120] or None,
                nao_necessita_leito=_so_asteriscos(leito_txt),
                cancelada=any("CANCEL" in norm(x) for x in extras),
                observacao="; ".join(x for x in extras if "CANCEL" not in norm(x))[:500] or None,
            ))
    if not linhas:
        raise ErroImportacao("Nenhum paciente encontrado nas abas da programação (cabeçalho com PRONTUÁRIO, PERFIL e REGULAÇÃO).")
    ano, mes = datas_vistas.most_common(1)[0][0] if datas_vistas else (hoje_local().year, hoje_local().month)
    cobertas: set[date] = set()
    for nome_aba, df in abas.items():
        try:
            cobertas.add(date(ano, mes, dia_da_aba(nome_aba) or 0))
        except ValueError:
            continue
    for x in linhas:
        if x["data"] is None or (x["data"].year, x["data"].month) != (ano, mes):
            # a coluna DATA às vezes vem vazia ou com outro dia: vale o dia da aba
            try:
                x["data"] = date(ano, mes, dia_da_aba(x["aba"]) or 0)
            except ValueError:
                pass
        if x["data"]:
            cobertas.add(x["data"])
            for c in ("data_cirurgia", "provavel_alta"):  # ano digitado errado na virada (ex.: 02/01/2025 numa programação de 01/01/2026)
                v = x[c]
                if v and v.year != x["data"].year:
                    try:
                        cand = v.replace(year=x["data"].year)
                    except ValueError:
                        continue
                    if -1 <= (cand - x["data"]).days <= 15 and not -1 <= (v - x["data"]).days <= 15:
                        x[c] = cand

    existentes = {
        (p.data_programada, p.prontuario_chave): p
        for p in db.scalars(select(m.ProgramacaoInternacao).where(m.ProgramacaoInternacao.data_programada.in_(cobertas)))
    }
    fila = _vincular_fila(db, {x["prontuario_chave"] for x in linhas})
    vistos: set = set()
    repetidas = preservadas = 0
    for x in linhas:
        if not x["data"]:
            r.ignoradas += 1
            continue
        k = (x["data"], x["prontuario_chave"])
        if k in vistos:
            repetidas += 1
            r.ignoradas += 1
            continue
        vistos.add(k)
        x.pop("aba")
        valores = {**{c: v for c, v in x.items() if c != "data"}, "data_programada": x["data"],
                   "fila_id": fila.get(x["prontuario_chave"]), "importacao_id": imp.id}
        atual = existentes.get(k)
        if atual is None:
            db.add(m.ProgramacaoInternacao(origem="importacao", **valores))
            r.inseridas += 1
        elif atual.origem == "sistema":  # editada no sistema: a planilha não sobrescreve
            preservadas += 1
            r.ignoradas += 1
        else:
            for c, v in valores.items():
                setattr(atual, c, v)
            if atual.origem == "controle":  # já veio do controle; agora está na programação
                atual.origem, atual.fora_programacao = "importacao", False
            r.atualizadas += 1
    sobra = [p for k, p in existentes.items() if k not in vistos and p.origem == "importacao"]
    for p in sobra:
        db.delete(p)
    r.removidas = len(sobra)
    r.periodo_inicio, r.periodo_fim = min(cobertas), max(cobertas)
    if repetidas:
        r.avisos.append(f"{repetidas} linha(s) repetida(s) no mesmo dia foram ignoradas.")
    if preservadas:
        r.avisos.append(f"{preservadas} paciente(s) editado(s) no sistema foram mantidos como estão (a planilha não sobrescreve).")
    if sobra:
        r.avisos.append(f"{len(sobra)} paciente(s) que não estão mais na planilha foram retirados da programação desses dias.")
    sem_data = sum(1 for x in linhas if not x.get("data"))
    if sem_data:
        r.avisos.append(f"{sem_data} linha(s) sem data foram ignoradas.")
    return r


# ------------------------------------------------------------------ importação do controle


def _desfecho_controle(clinica: str | None) -> str | None:
    s = norm(clinica)
    if not s:
        return None
    if "NAO INTERN" in s:
        return m.Desfecho.NAO_INTERNOU.value
    if "VIRTUAL" in s or "HOSPITAL DIA" in s or "HOSPITAL-DIA" in s:  # hospital-dia é leito virtual (ZZZ) no e-SUS
        return m.Desfecho.LEITO_VIRTUAL.value
    return m.Desfecho.INTERNOU.value


def importar_controle(db: Session, abas: dict[str, pd.DataFrame], imp: m.Importacao) -> Resultado:
    df = next(iter(abas.values()))
    hi = None
    for i in range(min(15, len(df))):
        vals = [norm(v) for v in df.iloc[i].tolist()]
        if "DATA" in vals and any(v.startswith("PRONT") for v in vals) and any(v.startswith("CLINICA DE INTERN") for v in vals):
            hi = i
            break
    if hi is None:
        raise ErroImportacao("Aba Internações eletivas sem o cabeçalho esperado (DATA, PRONT, CLÍNICA DE INTERNAÇÃO, Enf/Leito).")
    cab = [norm(v) for v in df.iloc[hi].tolist()]

    def pos(p: str) -> int | None:
        return next((j for j, c in enumerate(cab) if c.startswith(p)), None)

    P = dict(data=pos("DATA"), pront=pos("PRONT"), fila=pos("FILA CIR"), nome=pos("NOME"), idade=pos("ID"),
             solic=pos("CLINICA SOLIC"), proc=pos("PROCED"), clin=pos("CLINICA DE INTERN"), leito=pos("ENF"),
             obs1=pos("OBSERVACOES 1"), obs2=pos("OBSERVACOES 2"))
    if P["idade"] == P["data"]:
        P["idade"] = next((j for j, c in enumerate(cab) if c == "ID"), None)
    r = Resultado()
    linhas = []
    for _, row in df.iloc[hi + 1:].iterrows():
        vals = row.tolist()
        g = lambda k: vals[P[k]] if P.get(k) is not None and P[k] < len(vals) else None  # noqa: E731
        pront, d = chave_prontuario(g("pront")), data(g("data"))
        if not pront or not d:
            continue
        r.linhas_lidas += 1
        obs = "; ".join(x for x in (texto(g("obs1")), texto(g("obs2"))) if x)
        linhas.append(dict(d=d, k=pront, pront=codigo(g("pront")), nome=texto(g("nome")), idade=_idade(g("idade")),
                           solic=texto(g("solic")), proc=texto(g("proc")), clin=texto(g("clin")),
                           leito=texto(g("leito")), obs=obs or None, insercao=data(g("fila"))))
    if not linhas:
        raise ErroImportacao("Nenhuma linha com data e prontuário na aba Internações eletivas.")
    datas = {x["d"] for x in linhas}
    progs = list(db.scalars(select(m.ProgramacaoInternacao).where(m.ProgramacaoInternacao.data_programada.in_(datas))))
    for p in progs:  # reenviar o controle substitui a conferência desses dias
        p.controle_desfecho = p.controle_clinica = p.controle_leito = p.controle_obs = None
    db.execute(delete(m.ProgramacaoInternacao).where(m.ProgramacaoInternacao.data_programada.in_(datas),
                                                      m.ProgramacaoInternacao.origem == "controle"))
    por_chave = {(p.data_programada, p.prontuario_chave): p for p in progs if p.origem != "controle"}
    fila = _vincular_fila(db, {x["k"] for x in linhas})
    fora = 0
    for x in linhas:
        p = por_chave.get((x["d"], x["k"]))
        if p is None:
            p = m.ProgramacaoInternacao(
                data_programada=x["d"], prontuario=x["pront"], prontuario_chave=x["k"], nome=(x["nome"] or "")[:200] or None,
                idade=x["idade"], clinica=(x["solic"] or "")[:80] or None, procedimento=(x["proc"] or "")[:300] or None,
                data_insercao_fila=x["insercao"], tipo=m.ProgTipo.ELETIVA.value, regulacao="SEM INFORMAÇÃO",
                origem="controle", fora_programacao=True, fila_id=fila.get(x["k"]), importacao_id=imp.id,
            )
            db.add(p)
            por_chave[(x["d"], x["k"])] = p
            fora += 1
            r.inseridas += 1
        else:
            r.atualizadas += 1
        p.controle_desfecho = _desfecho_controle(x["clin"])
        p.controle_clinica = (x["clin"] or "")[:80] or None
        p.controle_leito = normalizar_leito(x["leito"])
        p.controle_obs = (x["obs"] or "")[:500] or None
    r.periodo_inicio, r.periodo_fim = min(datas), max(datas)
    if fora:
        r.avisos.append(f"{fora} paciente(s) do controle não estavam na programação e entraram como \"fora da programação\".")
    return r


# ------------------------------------------------------------------ conferência automática


def conferir(db: Session, hoje: date | None = None) -> Counter:
    """Recalcula o desfecho automático de toda a programação a partir das internações do e-SUS."""
    hoje = hoje or hoje_local()
    progs = list(db.scalars(select(m.ProgramacaoInternacao)))
    if not progs:
        return Counter()
    por_pront: dict[str, list[m.ProgramacaoInternacao]] = defaultdict(list)
    for p in progs:
        if p.prontuario_chave:
            por_pront[p.prontuario_chave].append(p)
    inicio = min(p.data_programada for p in progs) - timedelta(days=JANELA_ANTES)
    ints: dict[str, list[m.Internacao]] = defaultdict(list)
    for i in db.scalars(select(m.Internacao).where(m.Internacao.data_internacao >= inicio, m.Internacao.prontuario.is_not(None))):
        k = chave_prontuario(i.prontuario)
        if k in por_pront:
            ints[k].append(i)

    datas_esus = db.execute(select(func.min(m.Internacao.data_internacao), func.max(m.Internacao.data_internacao))).one()
    escolhida: dict[int, tuple[int, m.Internacao]] = {}
    for k, lista in ints.items():
        ps = [p for p in por_pront[k] if not p.cancelada]
        for i in lista:
            cand = [(abs((i.data_internacao - p.data_programada).days), -p.data_programada.toordinal(), p) for p in ps
                    if -JANELA_ANTES <= (i.data_internacao - p.data_programada).days <= JANELA_DEPOIS]
            if not cand:
                continue
            dist, _, p = min(cand, key=lambda c: (c[0], c[1]))
            atual = escolhida.get(p.id)
            if atual is None or (dist, i.leito_virtual) < (atual[0], atual[1].leito_virtual):
                escolhida[p.id] = (dist, i)

    cont: Counter = Counter()
    for p in progs:
        e = escolhida.get(p.id)
        if e:
            i = e[1]
            p.desfecho_auto = (m.Desfecho.LEITO_VIRTUAL if i.leito_virtual else m.Desfecho.INTERNOU).value
            p.internacao_id, p.data_internacao = i.id, i.data_internacao
            p.leito_real = None if i.leito_virtual else normalizar_leito(i.leito_codigo)
            p.especialidade_real = i.especialidade
        else:
            limite = p.data_programada + timedelta(days=JANELA_DEPOIS)
            coberto = datas_esus[0] is not None and datas_esus[0] <= p.data_programada <= datas_esus[1]
            if hoje <= limite:
                p.desfecho_auto = m.Desfecho.AGUARDANDO.value
            else:
                p.desfecho_auto = (m.Desfecho.NAO_INTERNOU if coberto else m.Desfecho.SEM_ESUS).value
            p.internacao_id = p.data_internacao = p.leito_real = p.especialidade_real = None
        cont[p.desfecho] += 1
    return cont


__all__ = ["ler_planilha_sapc", "importar_programacao", "importar_controle", "conferir", "MOTIVOS_NAO_INTERNACAO",
           "normalizar_leito", "chave_prontuario"]
