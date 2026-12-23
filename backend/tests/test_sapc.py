from datetime import date, timedelta

from . import amostras
from .conftest import entrar


def _fila(cliente, h):
    r = cliente.post("/api/importacoes", files={"arquivo": ("fila.xls", amostras.fila())}, headers=h)
    assert r.status_code == 201, r.text
    itens = cliente.get("/api/sapc/pacientes?lista=todos", headers=h).json()["itens"]
    return itens


def test_prontidao_e_exames(cliente):
    h = entrar(cliente)
    itens = _fila(cliente, h)
    assert len(itens) == 2 and all(i["classe"] == "sem_inicio" for i in itens)
    fid = itens[0]["id"]
    cat = {(c["grupo"], c["nome"]): c["id"] for c in cliente.get("/api/sapc/catalogo", headers=h).json()["itens"]}
    risco, consulta, ecg, usg = cat[("risco", "Risco cirúrgico")], cat[("consulta", "Consultas PO")], cat[("exame", "ECG")], cat[("exame", "USG")]

    # sem exames incluídos o grupo de exames não está completo
    f = cliente.put(f"/api/sapc/paciente/{fid}/item", json={"catalogo_id": risco, "situacao": "realizado", "validade_dias": 90}, headers=h).json()
    assert f["resumo"]["risco"]["completo"] and not f["resumo"]["exame"]["completo"] and f["classe"] == "preparo"
    cliente.put(f"/api/sapc/paciente/{fid}/item", json={"catalogo_id": consulta, "situacao": "realizado"}, headers=h)
    cliente.put(f"/api/sapc/paciente/{fid}/item", json={"catalogo_id": ecg, "situacao": "pendente"}, headers=h)
    r = cliente.put(f"/api/sapc/paciente/{fid}/item", json={"catalogo_id": usg, "situacao": "agendado"}, headers=h)
    assert r.status_code == 422  # agendado exige data
    amanha = (date.today() + timedelta(days=1)).isoformat()
    cliente.put(f"/api/sapc/paciente/{fid}/item", json={"catalogo_id": usg, "situacao": "agendado", "data_agendada": amanha}, headers=h)
    ex = cliente.get("/api/sapc/exames", headers=h).json()
    assert ex["total"] == 2 and ex["contagem"] == {"pendente": 1, "agendado": 1}
    assert cliente.get("/api/sapc/pacientes?lista=preparo", headers=h).json()["total"] == 1

    # marcação em lote conclui os exames: paciente pronto
    lote = cliente.post("/api/sapc/exames/lote", json={"itens": [[fid, ecg], [fid, usg]]}, headers=h).json()
    assert lote["atualizados"] == 2
    p = cliente.get("/api/sapc/pacientes?lista=prontos", headers=h).json()
    assert p["total"] == 1 and p["itens"][0]["id"] == fid and p["itens"][0]["dias_pronto"] == 0
    res = cliente.get("/api/sapc/resumo", headers=h).json()
    assert res["prontos"] == 1 and res["em_fila"] == 2 and res["pct_prontos"] == 50.0
    fl = cliente.get("/api/fila/pacientes?por_pagina=100", headers=h).json()["itens"]
    assert next(x for x in fl if x["id"] == fid)["sapc"]["classe"] == "pronto"

    # validade: realizado há 100 dias com validade de 90 dias está vencido e o paciente deixa de estar pronto
    antigo = (date.today() - timedelta(days=100)).isoformat()
    f = cliente.put(f"/api/sapc/paciente/{fid}/item", json={"catalogo_id": risco, "situacao": "realizado",
                                                            "data_realizacao": antigo, "validade_dias": 90}, headers=h).json()
    assert f["grupos"][0]["itens"][0]["estado"] == "vencido" and f["classe"] == "preparo"
    assert cliente.get("/api/sapc/pacientes?lista=todos&alerta=true", headers=h).json()["total"] == 1
    assert len(f["historico"]) >= 6

    # remover exame
    f = cliente.delete(f"/api/sapc/paciente/{fid}/item/{usg}", headers=h).json()
    assert all(i["nome"] != "USG" for i in f["grupos"][1]["itens"])


def test_permissoes_e_catalogo(cliente):
    h = entrar(cliente)
    itens = _fila(cliente, h)
    hd = entrar(cliente, "dir@exemplo.com")
    hn = entrar(cliente, "nir@exemplo.com")
    cat = cliente.get("/api/sapc/catalogo", headers=h).json()["itens"]
    risco = next(c["id"] for c in cat if c["grupo"] == "risco")
    corpo = {"catalogo_id": risco, "situacao": "realizado"}
    assert cliente.put(f"/api/sapc/paciente/{itens[0]['id']}/item", json=corpo, headers=hd).status_code == 403
    assert cliente.put(f"/api/sapc/paciente/{itens[0]['id']}/item", json=corpo, headers=hn).status_code == 200
    # direção vê nomes abreviados
    assert "TESTE" not in cliente.get("/api/sapc/pacientes?lista=todos", headers=hd).json()["itens"][0]["nome"]
    # catálogo: só superadmin cria
    novo = {"grupo": "exame", "nome": "Ecocardiograma", "validade_dias": 120}
    assert cliente.post("/api/sapc/catalogo", json=novo, headers=hn).status_code == 403
    c = cliente.post("/api/sapc/catalogo", json=novo, headers=h)
    assert c.status_code == 201
    assert cliente.post("/api/sapc/catalogo", json=novo, headers=h).status_code == 409
    e = cliente.put(f"/api/sapc/catalogo/{c.json()['id']}", json={**novo, "ativo": False}, headers=h).json()
    assert e["ativo"] is False
    assert cliente.post("/api/sapc/catalogo", json={**novo, "nome": "X", "validade_dias": 365}, headers=h).status_code == 422
