"""Leitura dos arquivos exportados pelo SMSRio e pelo e-SUS Report.

O SMSRio exporta ".xls" em dois formatos: Excel binário (BIFF) e página HTML com
extensão .xls. O e-SUS Report exporta CSV separado por ";" em Latin-1, com linhas
de título antes do cabeçalho. Aqui tudo vira um DataFrame de textos.
"""

from __future__ import annotations

import csv
import io
import re
import unicodedata
from datetime import date, datetime

import pandas as pd

from .tipos import ErroImportacao


def _decodificar(conteudo: bytes) -> str:
    for enc in ("utf-8", "cp1252", "latin-1"):
        try:
            return conteudo.decode(enc)
        except UnicodeDecodeError:
            continue
    return conteudo.decode("latin-1", errors="replace")


def ler_tabela(conteudo: bytes, nome_arquivo: str = "") -> pd.DataFrame:
    """Lê o arquivo e devolve a primeira tabela, sem cabeçalho (o cabeçalho é localizado depois)."""
    inicio = conteudo[:8]
    try:
        if inicio.startswith(b"\xd0\xcf\x11\xe0"):  # Excel 97-2003 (BIFF)
            return pd.read_excel(io.BytesIO(conteudo), header=None, dtype=str, engine="xlrd")
        if inicio.startswith(b"PK"):  # .xlsx
            return pd.read_excel(io.BytesIO(conteudo), header=None, dtype=str)
        texto = _decodificar(conteudo)
        if "<table" in texto[:200000].lower() or texto.lstrip().lower().startswith("<html"):
            if "<table" not in texto.lower():
                raise ErroImportacao(
                    "O arquivo é uma página HTML sem tabela. Parece um Excel salvo como página da web: "
                    "exporte novamente do sistema de origem ou salve como .xlsx."
                )
            tabelas = pd.read_html(io.StringIO(texto), flavor="lxml", header=None, thousands=None, keep_default_na=True)
            return _cabecalho_como_linha(max(tabelas, key=len))
        linhas = list(csv.reader(io.StringIO(texto), delimiter=";"))
        largura = max((len(l) for l in linhas), default=0)
        return pd.DataFrame([l + [None] * (largura - len(l)) for l in linhas], dtype=object)
    except ErroImportacao:
        raise
    except Exception as exc:  # pragma: no cover - mensagem amigável
        raise ErroImportacao(f"Não foi possível ler o arquivo {nome_arquivo!r}: {exc}") from exc


def _cabecalho_como_linha(df: pd.DataFrame) -> pd.DataFrame:
    """read_html usa <th> como cabeçalho; devolvemos o cabeçalho como primeira linha."""
    df = df.astype(object)
    if isinstance(df.columns, pd.RangeIndex):
        return df
    if isinstance(df.columns, pd.MultiIndex):
        cab = [c[-1] for c in df.columns]
    else:
        cab = list(df.columns)
    topo = pd.DataFrame([cab], columns=range(len(cab)), dtype=object)
    df.columns = range(len(cab))
    return pd.concat([topo, df], ignore_index=True)


def norm(texto: object) -> str:
    """Maiúsculas sem acento e sem espaços repetidos, para comparar cabeçalhos e valores."""
    if texto is None or (isinstance(texto, float) and pd.isna(texto)):
        return ""
    s = unicodedata.normalize("NFKD", str(texto)).encode("ascii", "ignore").decode()
    s = s.replace("\u200b", "")
    return re.sub(r"\s+", " ", s).strip().upper()


def com_cabecalho(bruto: pd.DataFrame, obrigatorias: list[str], max_linhas: int = 15) -> pd.DataFrame:
    """Encontra a linha de cabeçalho que contém as colunas obrigatórias e usa-a como cabeçalho."""
    alvo = {norm(c) for c in obrigatorias}
    for i in range(min(max_linhas, len(bruto))):
        valores = [norm(v) for v in bruto.iloc[i].tolist()]
        if alvo.issubset(set(valores)):
            df = bruto.iloc[i + 1 :].copy()
            nomes, vistos = [], {}
            for v in valores:
                v = v or "_VAZIA"
                vistos[v] = vistos.get(v, 0) + 1
                nomes.append(v if vistos[v] == 1 else f"{v}_{vistos[v]}")
            df.columns = nomes
            df = df.dropna(how="all")
            return df.reset_index(drop=True)
    raise ErroImportacao("Cabeçalho não encontrado. Colunas esperadas: " + ", ".join(obrigatorias))


# ----------------------------------------------------------------- conversões de valores


def texto(v: object) -> str | None:
    if v is None or (isinstance(v, float) and pd.isna(v)) or v is pd.NA:
        return None
    s = str(v).replace("\u200b", "").strip()
    if s in {"", "-", "nan", "NaN", "None", "NaT"}:
        return None
    return s


def codigo(v: object) -> str | None:
    """CNS, prontuário, AIH e códigos: só dígitos, sem o '.0' que o Excel acrescenta nem o '=\"...\"'."""
    s = texto(v)
    if s is None:
        return None
    s = s.strip('="')
    if re.fullmatch(r"\d+\.0+", s):
        s = s.split(".")[0]
    if re.fullmatch(r"\d+(\.\d+)?[eE]\+\d+", s):
        s = str(int(float(s)))
    return s or None


def inteiro(v: object) -> int | None:
    s = codigo(v)
    if s is None:
        return None
    m = re.match(r"-?\d+", s)
    return int(m.group()) if m else None


_FORMATOS = (
    "%d/%m/%Y %H:%M:%S",
    "%d/%m/%Y %H:%M",
    "%d/%m/%Y",
    "%Y-%m-%d %H:%M:%S",
    "%Y-%m-%d %H:%M",
    "%Y-%m-%d",
    "%Y-%m-%dT%H:%M:%S",
)


def data_hora(v: object) -> datetime | None:
    s = texto(v)
    if s is None:
        return None
    s = re.sub(r"\s+", " ", s)
    for f in _FORMATOS:
        try:
            return datetime.strptime(s, f)
        except ValueError:
            continue
    return None


def data(v: object) -> date | None:
    dh = data_hora(v)
    return dh.date() if dh else None


def sim_nao(v: object) -> bool:
    return norm(v) in {"SIM", "S", "TRUE", "1"}


def combinar(d: date | None, hora: object) -> datetime | None:
    if d is None:
        return None
    h = texto(hora)
    if not h:
        return None
    if re.fullmatch(r"\d{1,2}:\d{2}(:\d{2})?", h):
        partes = [int(p) for p in h.split(":")] + [0]
        return datetime(d.year, d.month, d.day, partes[0], partes[1], partes[2])
    return data_hora(h)


def telefones(v: object) -> str | None:
    s = texto(v)
    if not s:
        return None
    vistos: list[str] = []
    for t in re.split(r"[,;/]", s):
        t = re.sub(r"\D", "", t)
        if len(t) >= 8 and t not in vistos:
            vistos.append(t)
    return ", ".join(vistos) or None
