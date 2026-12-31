from . import amostras
from .conftest import entrar


def _carregar(cliente, h):
    for nome, conteudo in [("fila.xls", amostras.fila()), ("salas.xls", amostras.cirurgias()),
                           ("leitos.xls", amostras.leitos_hosp()), ("internacao.csv", amostras.internacoes_csv())]:
        r = cliente.post("/api/importacoes", files={"arquivo": (nome, conteudo)}, headers=h)
        assert r.status_code == 201, r.text


def test_login_invalido(cliente):
    assert cliente.post("/api/auth/login", json={"email": "admin@exemplo.com", "senha": "errada"}).status_code == 401
    assert cliente.get("/api/fila/resumo").status_code == 401


def test_telas(cliente):
    h = entrar(cliente)
    _carregar(cliente, h)
    r = cliente.get("/api/fila/resumo?recorte=2026-12-21", headers=h).json()
    assert r["total"] == 2 and r["judicializados"] == 1
    assert sum(p["total"] for p in r["procedimentos"]) == 2 and all(p["especialidade"] for p in r["procedimentos"])
    anos = r["matriz_especialidade_ano"]["anos"]
    assert anos == list(range(anos[0], anos[-1] + 1)) and isinstance(r["tempo_ate_cirurgia"], list)
    faixas = cliente.get("/api/fila/resumo?recorte=2026-12-21", headers=h).json()["faixas_espera"]
    assert [x["faixa"] for x in faixas][-1] == "Acima de 365 dias" and sum(x["total"] for x in faixas) == 2
    assert cliente.get("/api/fila/pacientes?recorte=2026-12-21&idade_max=18", headers=h).json()["total"] == 1
    assert cliente.get("/api/fila/pacientes?recorte=2026-12-21&espera_min=366", headers=h).json()["total"] == 2
    r = cliente.get("/api/fila/pacientes?recorte=2026-12-21&ordenar=espera&desc=true", headers=h).json()
    assert r["itens"][0]["espera_dias"] >= r["itens"][-1]["espera_dias"] and sum(r["por_ano"].values()) == 2
    assert cliente.get("/api/fila/pacientes?ordenar=nome", headers=h).status_code == 422
    r = cliente.get("/api/fila/saidas?inicio=2000-01-01&fim=2026-12-31&ordenar=espera", headers=h).json()
    assert sum(x["total"] for x in r["por_mes"]) == r["total"] == sum(x["saidas"] for x in r["por_especialidade"])
    assert r["por_mes"][0]["mes"] == "2000-01" and len(r["por_mes"]) == 27 * 12
    r = cliente.get("/api/fila/pacientes?recorte=2026-12-21&especialidade=CIRURGIA GERAL", headers=h).json()
    assert r["total"] == 1 and r["itens"][0]["nome"] == "MARIA TESTE"
    fid = r["itens"][0]["id"]
    assert cliente.post(f"/api/fila/{fid}/observacoes", json={"texto": "Contato feito"}, headers=h).status_code == 201
    assert cliente.get(f"/api/fila/{fid}", headers=h).json()["observacoes"][0]["texto"] == "Contato feito"

    r = cliente.get("/api/centro/resumo?inicio=2026-12-01&fim=2026-12-02", headers=h).json()
    assert r["realizadas"] == 2 and r["suspensas"] == 1 and r["programadas"] == 2
    assert r["taxa_suspensao"] == 50.0 and r["atraso_medio_primeira_min"] == 30
    assert sum(d["realizadas"] for d in r["por_dia"]) == 2 and sum(d["programadas"] for d in r["por_dia"]) == 2
    q = "/api/centro/registros?inicio=2026-12-01&fim=2026-12-02"
    assert cliente.get(q + "&grupo=realizadas", headers=h).json()["total"] == 2
    assert cliente.get(q + "&grupo=suspensas&ordenar=duracao&desc=false", headers=h).json()["total"] == 1
    assert r["taxa_utilizacao"] is None  # sem grade de horários cadastrada
    q = "?inicio=2026-12-01&fim=2026-12-02"
    a = cliente.get("/api/centro/realizadas" + q, headers=h).json()
    assert a["realizadas"] == 2 and sum(l["total"] for l in a["matriz_ano_fila"]["linhas"]) == 2
    s_ = cliente.get("/api/centro/suspensas" + q, headers=h).json()
    assert s_["suspensas"] == 1 and s_["taxa_suspensao"] == 50.0 and s_["principal_motivo"]
    sa = cliente.get("/api/centro/salas" + q, headers=h).json()
    assert sa["atraso_medio_min"] == 30 and sum(x["quantidade"] for x in sa["resumo"]) == 2
    me = cliente.get("/api/centro/mensal?ano=2026&mes=12", headers=h).json()
    assert me["atual"]["realizadas"] == 2 and me["acumulado"]["realizadas"] >= 2 and me["meses"][-1]["mes"] == "2026-12"

    r = cliente.get("/api/leitos/mapa", headers=h).json()
    assert r["indicadores"]["instalados"] == 4 and r["indicadores"]["operacionais"] == 3
    assert r["indicadores"]["taxa_ocupacao"] == 33.3
    r = cliente.get("/api/leitos/saidas?inicio=2026-12-01&fim=2026-12-31", headers=h).json()
    assert r["saidas"] == 2 and r["saidas_leitos_virtuais"] == 1 and r["por_tipo"]["evasao"] == 1
    q = "?inicio=2020-01-01&fim=2030-12-31"
    v = cliente.get("/api/leitos/visao" + q, headers=h).json()
    assert v["atual"]["instalados"] == 4 and v["saidas"] == 2 and v["dias_com_censo"] >= 1
    assert sum(x["valor"] for x in v["por_especialidade"]["saidas"]) == 2
    b = cliente.get("/api/leitos/bmh" + q, headers=h).json()
    assert b["mensal"] and any(i["indicador"] == "Taxa de ocupação" for i in b["indicadores"])
    assert sum(l["total"] for l in b["linhas"] if l["chave"] in ("altas", "altas_outros", "obitos", "transferencias")) == 2
    assert cliente.get("/api/leitos/fila" + q, headers=h).status_code == 200
    for lista in ("internados", "status", "impedidos", "reservas", "entradas", "saidas", "transferencias", "passagens", "ocupacao"):
        rr = cliente.get(f"/api/leitos/registros{q}&lista={lista}&ordenar=leito&desc=true", headers=h)
        assert rr.status_code == 200, lista
    # censo antigo pelo título do arquivo e histórico de impedimentos
    r = cliente.post("/api/importacoes", files={"arquivo": ("l.xls", amostras.leitos_hosp("10/12/2026 08:00"))}, headers=h).json()
    assert r["referencia"].startswith("2026-12-10T08:00")
    r2 = cliente.post("/api/importacoes", files={"arquivo": ("l.xls", amostras.leitos_hosp("10/12/2026 08:00"))}, headers=h).json()
    assert r2["removidas"] == 4  # o mesmo censo enviado de novo substitui o anterior
    # arquivo unificado (hospitalar + emergência no mesmo arquivo)
    ru = cliente.post("/api/importacoes", files={"arquivo": ("u.xls", amostras.leitos_unificado("03/11/2026 12:04"))}, headers=h).json()
    assert ru["tipo"] == "leitos_hospitalar" and ru["inseridas"] == 2 and "3 macas" in ru["mensagem"]
    ult = cliente.get("/api/importacoes", headers=h).json()
    em = next(i for i in ult if i["tipo"] == "leitos_emergencia" and i["referencia"].startswith("2026-11-03T12:04"))
    assert em["inseridas"] == 3
    ri = cliente.post("/api/importacoes", files={"arquivo": ("imp.xls", amostras.impedimentos())}, headers=h).json()
    assert ri["tipo"] == "impedimentos" and ri["inseridas"] == 3
    v = cliente.get("/api/leitos/visao?inicio=2026-12-01&fim=2026-12-05", headers=h).json()
    assert v["impedimentos_fonte"] == "historico"  # sem censo no período, usa o histórico
    assert {x["motivo"]: x["leito_dia"] for x in v["impedimentos"]} == {"Isolamento": 4}
    v = cliente.get("/api/leitos/visao?inicio=2026-12-01&fim=2026-12-10", headers=h).json()
    assert v["impedimentos_fonte"] == "censo"
    im = cliente.get("/api/leitos/registros?inicio=2026-12-01&fim=2026-12-31&lista=impedidos", headers=h).json()
    assert im["total"] == 3 and any(c["chave"] == "liberacao" for c in im["colunas"])
    co = cliente.get("/api/leitos/conciliacao", headers=h).json()
    assert co["resumo"].get("Confere") == 1 and any(x["situacao"].startswith("Bloqueio aberto, mas leito ocupado") for x in co["itens"])
    st = cliente.get(f"/api/leitos/registros{q}&lista=status", headers=h).json()
    assert st["total"] == 4 and st["colunas"][0]["chave"] == "leito"


def test_perfis(cliente):
    h = entrar(cliente)
    _carregar(cliente, h)
    d = entrar(cliente, "dir@exemplo.com")
    item = cliente.get("/api/fila/pacientes?recorte=2026-12-21", headers=d).json()["itens"][0]
    assert item["cns"] is None and item["nome"].endswith(".")  # Direção não vê identificação
    assert cliente.post("/api/importacoes", files={"arquivo": ("f.xls", amostras.fila())}, headers=d).status_code == 403
    assert cliente.get("/api/usuarios", headers=d).status_code == 403
    nir = entrar(cliente, "nir@exemplo.com")
    assert cliente.post("/api/importacoes", files={"arquivo": ("f.xls", amostras.fila())}, headers=nir).status_code == 201


def test_gestao_de_usuarios(cliente):
    h = entrar(cliente)
    r = cliente.post("/api/usuarios", json={"nome": "Analista", "email": "ana@exemplo.com", "perfil": "analista",
                                            "senha": "12345678"}, headers=h)
    assert r.status_code == 201
    uid = r.json()["id"]
    assert cliente.patch(f"/api/usuarios/{uid}", json={"ativo": False}, headers=h).json()["ativo"] is False
    assert cliente.post("/api/auth/login", json={"email": "ana@exemplo.com", "senha": "12345678"}).status_code == 401


def test_coletor_automatico(cliente, monkeypatch):
    from app.config import get_settings
    f = {"arquivo": ("internacao.csv", amostras.internacoes_csv())}
    monkeypatch.setattr(get_settings(), "coletor_token", None)
    assert cliente.post("/api/importacoes/coletor", files=f).status_code == 503
    monkeypatch.setattr(get_settings(), "coletor_token", "c" * 40)
    assert cliente.post("/api/importacoes/coletor", files=f, headers={"X-Coletor-Token": "errada"}).status_code == 401
    r = cliente.post("/api/importacoes/coletor", files=f, headers={"X-Coletor-Token": "c" * 40})
    assert r.status_code == 201 and not r.json()["repetido"] and r.json()["importacao"]["usuario_nome"] == "Coletor automático"
    r = cliente.post("/api/importacoes/coletor", files={"arquivo": ("x.csv", amostras.internacoes_csv())}, headers={"X-Coletor-Token": "c" * 40})
    assert r.json()["repetido"]


def test_melhora_clinica_fora_da_fila_com_prazo(cliente):
    from datetime import timedelta

    from app.relogio import hoje

    h = entrar(cliente)
    status = "EM FILA, AGUARDANDO MELHORA CLÍNICA (PRAZO ATÉ 180 DIAS)"

    def situacao(dias):
        arq = amostras.fila(status, (hoje() - timedelta(days=dias)).isoformat())
        assert cliente.post("/api/importacoes", files={"arquivo": ("fila.xls", arq)}, headers=h).status_code == 201
        return cliente.get("/api/fila/melhora-clinica", headers=h).json()

    r = situacao(181)
    assert r["total"] == r["vencido"] == r["sem_registro"] == 1 and r["itens"][0]["dias_restantes"] == -1
    assert situacao(180)["vencendo"] == 1  # último dia do prazo ainda não venceu
    r = situacao(10)
    assert r["no_prazo"] == 1 and r["itens"][0]["dias_restantes"] == 170
    fid = r["itens"][0]["id"]
    # fora da fila hoje, no SAPC e na lista; dentro dela antes da mudança de status
    res = cliente.get("/api/fila/resumo", headers=h).json()
    assert res["total"] == 1 and res["melhora_clinica"]["total"] == 1 and res["evolucao"][0]["total"] == 2
    assert cliente.get("/api/fila/pacientes", headers=h).json()["total"] == 1
    assert cliente.get("/api/sapc/resumo", headers=h).json()["em_fila"] == 1
    cliente.post(f"/api/fila/{fid}/observacoes", json={"texto": "Reavaliar em janeiro"}, headers=h)
    r = cliente.get("/api/fila/melhora-clinica", headers=h).json()
    assert r["sem_registro"] == 0 and r["itens"][0]["ultima_observacao"] == "Reavaliar em janeiro"
    # voltou a aguardar cirurgia: volta para a fila
    cliente.post("/api/importacoes", files={"arquivo": ("fila.xls", amostras.fila())}, headers=h)
    assert cliente.get("/api/fila/resumo", headers=h).json()["total"] == 2
