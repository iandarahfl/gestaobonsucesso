from . import amostras
from .conftest import entrar


def _enviar(cliente, h, nome, conteudo, status=201):
    r = cliente.post("/api/importacoes", files={"arquivo": (nome, conteudo)}, headers=h)
    assert r.status_code == status, r.text
    return r.json()


def test_programacao_e_conferencia(cliente):
    h = entrar(cliente)
    _enviar(cliente, h, "internacao.csv", amostras.internacoes_csv())
    imp = _enviar(cliente, h, "12 - DEZEMBRO - PROGRAMAÇÃO DE INTERNAÇÃO.xlsx", amostras.programacao_xlsx())
    assert imp["tipo"] == "programacao" and imp["inseridas"] == 5
    assert imp["periodo_inicio"] == "2026-12-01" and imp["periodo_fim"] == "2026-12-04"

    d = cliente.get("/api/sapc/programacao/dia?data=2026-12-01", headers=h).json()
    por = {x["prontuario"]: x for x in d["itens"]}
    assert por["1001"]["desfecho"] == "internou" and por["1001"]["leito_real"] == "121/01"
    assert por["5555"]["desfecho"] == "nao_internou" and "sem_motivo" in por["5555"]["pendencias"]
    assert por["7777"]["desfecho"] == "cancelada"
    assert {(q["perfil"], q["sexo"]): q["pacientes"] for q in d["quantitativo"]} == {("Adulto", "Feminino"): 1, ("Adulto", "Masculino"): 1}

    d2 = cliente.get("/api/sapc/programacao/dia?data=2026-12-02", headers=h).json()["itens"][0]
    assert d2["tipo"] == "tratamento_clinico" and d2["nao_necessita_leito"] and d2["desfecho"] == "leito_virtual"
    d3 = cliente.get("/api/sapc/programacao/dia?data=2026-12-03", headers=h).json()["itens"][0]
    assert d3["tipo"] == "emergencia" and d3["leito_programado"] == "146/05" and "leito_diferente" in d3["pendencias"]

    # controle do Carlos: diverge em 5555 e traz um paciente fora da programação
    imp = _enviar(cliente, h, "Controle_transferências.xlsx", amostras.controle_xlsx())
    assert imp["tipo"] == "controle_eletivas" and imp["inseridas"] == 1 and imp["atualizadas"] == 2
    conf = cliente.get("/api/sapc/programacao/conferir?mes=2026-12", headers=h).json()["itens"]
    pend = {x["prontuario"]: set(x["pendencias"]) for x in conf}
    assert {"diverge_controle", "sem_motivo", "documentos"} <= pend["5555"]
    assert "fora_programacao" in pend["8888"]

    # conferência manual: motivo, documentos e desfecho prevalecem
    pid = por["5555"]["id"]
    r = cliente.put(f"/api/sapc/programacao/{pid}/conferencia", headers=h, json={
        "desfecho_manual": "nao_internou", "motivo_nao_internacao": "Paciente não compareceu",
        "folha_devolvida": True, "documento_devolvido": True})
    assert r.status_code == 200 and r.json()["pendencias"] == []
    assert cliente.put(f"/api/sapc/programacao/{pid}/conferencia", headers=h, json={"motivo_nao_internacao": "inventado"}).status_code == 422

    mes = cliente.get("/api/sapc/programacao/mes?mes=2026-12", headers=h).json()
    assert mes["programados"] == 6 and mes["canceladas"] == 1
    assert mes["desfechos"]["internou"] >= 2 and mes["motivos"] == [{"motivo": "Paciente não compareceu", "pacientes": 1}]

    # reenviar a mesma planilha não duplica e mantém a conferência manual
    imp = _enviar(cliente, h, "prog.xlsx", amostras.programacao_xlsx())
    assert imp["inseridas"] == 0 and imp["atualizadas"] == 5
    x = cliente.get("/api/sapc/programacao/dia?data=2026-12-01", headers=h).json()["itens"]
    assert next(i for i in x if i["prontuario"] == "5555")["motivo_nao_internacao"] == "Paciente não compareceu"

    # direção vê sem nome e prontuário e não confere
    hd = entrar(cliente, "dir@exemplo.com")
    x = cliente.get("/api/sapc/programacao/dia?data=2026-12-01", headers=hd).json()["itens"][0]
    assert x["prontuario"] is None and x["nome"].endswith(".")
    assert cliente.put(f"/api/sapc/programacao/{pid}/conferencia", headers=hd, json={}).status_code == 403


def test_perfil_sapc_importa_so_programacao(cliente, db):
    from app import models as m
    from app.security import gerar_hash

    db.add(m.Usuario(nome="Sapc Teste", email="sapc@exemplo.com", perfil="sapc", senha_hash=gerar_hash("senha-segura")))
    db.commit()
    h = entrar(cliente, "sapc@exemplo.com")
    _enviar(cliente, h, "prog.xlsx", amostras.programacao_xlsx())
    _enviar(cliente, h, "fila.xls", amostras.fila(), status=422)


def test_cadastro_remarcar_cancelar(cliente):
    h = entrar(cliente)
    _enviar(cliente, h, "fila.xls", amostras.fila())
    achados = cliente.get("/api/sapc/programacao/buscar-fila?q=TESTE", headers=h).json()["itens"]
    assert achados
    fid = achados[0]["id"]

    r = cliente.post("/api/sapc/programacao", headers=h, json={"data_programada": "2027-01-05", "fila_id": fid, "leito_programado": "222.4", "perfil": "ADULTO"})
    assert r.status_code == 201, r.text
    p = r.json()
    assert p["nome"] == achados[0]["nome"] and p["leito_programado"] == "222/04" and p["origem"] == "sistema" and p["desfecho"] == "aguardando"
    # mesmo paciente no mesmo dia: recusado; outro paciente no mesmo leito: alerta
    assert cliente.post("/api/sapc/programacao", headers=h, json={"data_programada": "2027-01-05", "fila_id": fid}).status_code == 409
    assert cliente.post("/api/sapc/programacao", headers=h, json={"data_programada": "2027-01-05", "nome": "AVULSO TESTE",
                                                                   "regulacao": "TRATAMENTO CLINICO", "leito_programado": "222/04"}).status_code == 201
    dia = cliente.get("/api/sapc/programacao/dia?data=2027-01-05", headers=h).json()
    assert all("leito_repetido" in x["alertas"] for x in dia["itens"])
    assert {x["tipo"] for x in dia["itens"]} == {"eletiva", "tratamento_clinico"}
    assert cliente.post("/api/sapc/programacao", headers=h, json={"data_programada": "2027-01-05", "nome": "X", "leito_programado": "abc"}).status_code == 422

    e = cliente.put(f"/api/sapc/programacao/{p['id']}", headers=h, json={**{k: p[k] for k in ("perfil", "nome", "prontuario", "clinica", "procedimento")},
                                                                       "data_programada": "2027-01-05", "nao_necessita_leito": True, "fila_id": fid})
    assert e.status_code == 200 and e.json()["leito_programado"] is None and e.json()["nao_necessita_leito"]

    n = cliente.post(f"/api/sapc/programacao/{p['id']}/remarcar", headers=h, json={"nova_data": "2027-01-08", "motivo": "sem leito"})
    assert n.status_code == 201 and n.json()["data_programada"] == "2027-01-08"
    velho = next(x for x in cliente.get("/api/sapc/programacao/dia?data=2027-01-05", headers=h).json()["itens"] if x["id"] == p["id"])
    assert velho["desfecho"] == "nao_internou" and velho["motivo_nao_internacao"] == "Cirurgia remarcada"
    assert velho["outras_datas"] == ["2027-01-08"]

    c = cliente.post(f"/api/sapc/programacao/{n.json()['id']}/cancelar", headers=h, json={"motivo": "paciente desistiu"})
    assert c.json()["desfecho"] == "cancelada"
    assert cliente.delete(f"/api/sapc/programacao/{n.json()['id']}", headers=h).status_code == 204


def test_reenvio_nao_sobrescreve_edicao(cliente):
    h = entrar(cliente)
    _enviar(cliente, h, "prog.xlsx", amostras.programacao_xlsx())
    x = next(i for i in cliente.get("/api/sapc/programacao/dia?data=2026-12-01", headers=h).json()["itens"] if i["prontuario"] == "1001")
    corpo = {k: x[k] for k in ("perfil", "nome", "prontuario", "clinica", "procedimento", "regulacao")}
    assert cliente.put(f"/api/sapc/programacao/{x['id']}", headers=h, json={**corpo, "data_programada": "2026-12-01", "leito_programado": "131/07"}).status_code == 200
    imp = _enviar(cliente, h, "prog.xlsx", amostras.programacao_xlsx())
    assert "editado(s) no sistema" in imp["mensagem"]
    x = next(i for i in cliente.get("/api/sapc/programacao/dia?data=2026-12-01", headers=h).json()["itens"] if i["prontuario"] == "1001")
    assert x["leito_programado"] == "131/07"


def test_indicadores_com_salas(cliente):
    h = entrar(cliente)
    _enviar(cliente, h, "internacao.csv", amostras.internacoes_csv())
    _enviar(cliente, h, "prog.xlsx", amostras.programacao_xlsx())
    r = cliente.get("/api/sapc/programacao/indicadores?de=2026-12&ate=2026-12", headers=h).json()
    assert r["salas"]["periodo"] is None and r["pct_cirurgia"] is None
    _enviar(cliente, h, "ExtracaoPeriodoSalasCirurgicas.xls", amostras.cirurgias())
    r = cliente.get("/api/sapc/programacao/indicadores?de=2026-12&ate=2026-12", headers=h).json()
    assert r["programados"] == 5 and r["canceladas"] == 1
    assert r["salas"]["situacao"].get("realizada") == 1 and r["cirurgia_realizada"] == 1
    assert r["espera_mediana"] == 30.5  # inserção 01/11; internações em 01, 01, 02 e 03/12
    assert [x["mes"] for x in r["mensal"]] == ["2026-12"]
    assert {x["grupo"] for x in r["por_regulacao"]} >= {"SISREG", "SER"}
    assert cliente.get("/api/sapc/programacao/indicadores?de=2026-12&ate=2026-11", headers=h).status_code == 422
    hd = entrar(cliente, "dir@exemplo.com")
    assert cliente.get("/api/sapc/programacao/indicadores?de=2026-12&ate=2026-12", headers=hd).status_code == 200


def test_normalizacoes_planilhas_antigas():
    from app.importers.programacao import _so_asteriscos, normalizar_regulacao
    assert all(_so_asteriscos(v) for v in ("***", "XXX", "xxx", "NÃO SERÁ NECESSÁRIO", "NÃO PRECISA"))
    assert not any(_so_asteriscos(v) for v in ("222/01", "", None, "X"))
    assert normalizar_regulacao("EMRGENCIA") == "EMERGÊNCIA" and normalizar_regulacao("TRATAMENTO CLINICO ") == "TRATAMENTO CLÍNICO"


def test_abas_com_dia_e_mes():
    from app.importers.programacao import dia_da_aba
    assert [dia_da_aba(n) for n in ("05", "5", "05-01", "31-01", "05.01.2026", "Plan2", "32", "2026")] == [5, 5, 5, 31, 5, None, None, None]
