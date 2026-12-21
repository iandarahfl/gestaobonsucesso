import calendar
from datetime import date


def pagina(itens: list, n: int, por_pagina: int) -> dict:
    total = len(itens)
    paginas = max(1, -(-total // por_pagina))
    n = min(n, paginas)
    return {"total": total, "pagina": n, "paginas": paginas, "itens": itens[(n - 1) * por_pagina: n * por_pagina]}


def fim_do_mes(ano: int, mes: int) -> date:
    return date(ano, mes, calendar.monthrange(ano, mes)[1])


def meses_ate(d: date, n: int) -> list[tuple[int, int]]:
    """Os n meses que terminam no mês de d, do mais antigo ao mais recente."""
    out = []
    ano, mes = d.year, d.month
    for _ in range(n):
        out.append((ano, mes))
        mes -= 1
        if mes == 0:
            ano, mes = ano - 1, 12
    return out[::-1]


def mediana(vals: list[float]) -> float | None:
    v = sorted(vals)
    if not v:
        return None
    k = len(v) // 2
    return v[k] if len(v) % 2 else (v[k - 1] + v[k]) / 2
