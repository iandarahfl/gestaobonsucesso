"""Relógio do sistema no horário de Brasília (o servidor roda em UTC).

Datas e horas são gravadas sem fuso, já no horário local do hospital.
"""
from datetime import date, datetime
from zoneinfo import ZoneInfo

FUSO = ZoneInfo("America/Sao_Paulo")


def agora() -> datetime:
    return datetime.now(FUSO).replace(tzinfo=None)


def hoje() -> date:
    return agora().date()
