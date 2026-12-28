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
