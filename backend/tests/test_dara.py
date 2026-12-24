"""Testes da assistente Dara (/api/dara/saude e /api/dara/analisar)."""

import urllib.error

import pytest

from app.api import dara
from app.config import Settings
from .conftest import entrar


@pytest.fixture(autouse=True)
def _isolar_settings_dara(monkeypatch):
    """Garante modo mock determinístico nos testes mesmo com backend/.env preenchido."""
    monkeypatch.setattr(
        dara,
        "get_settings",
        lambda: Settings(_env_file=None, dara_mode="mock", dara_api_key=None, dara_webhook_url=None),
    )


def _snapshot_basico(**sobrescrever):
    base = {
        "route": "/leitos",
        "screenTitle": "Gestão de Leitos",
        "tab": "Mapa Atual",
        "filters": {"predio": "Prédio 1", "setor": ["UTI Adulto"]},
        "kpis": [
            {"label": "Taxa de ocupação", "value": "82,5%", "status": "ok"},
            {"label": "Leitos livres", "value": 14, "status": "ok"},
        ],
        "seriesSummary": [],
        "updatedAt": "2026-12-24T11:00:00Z",
    }
    base.update(sobrescrever)
    return base


def test_saude_e_analisar_exigem_autenticacao(cliente):
    assert cliente.get("/api/dara/saude").status_code == 401
    r = cliente.post(
        "/api/dara/analisar",
        json={"question": "Resumo da tela", "mode": "resumo", "snapshot": _snapshot_basico()},
    )
    assert r.status_code == 401


@pytest.mark.parametrize("email", ["admin@exemplo.com", "dir@exemplo.com"])
def test_acesso_superadmin_e_direcao(cliente, email):
    headers = entrar(cliente, email)
    saude = cliente.get("/api/dara/saude", headers=headers)
    assert saude.status_code == 200
    assert saude.json() == {"ok": True, "mode": "mock", "configured": False}

    resp = cliente.post(
        "/api/dara/analisar",
        headers=headers,
        json={"question": "Faça um resumo executivo", "mode": "resumo", "snapshot": _snapshot_basico()},
    )
    assert resp.status_code == 200
    dados = resp.json()
    assert dados["status"] == "ok"
    assert dados["mode"] == "mock"
    assert dados["headline"]
    assert dados["summary"]
    assert isinstance(dados["highlights"], list) and len(dados["highlights"]) >= 1
    assert dados["alerts"] == []
    assert isinstance(dados["suggestedQuestions"], list) and len(dados["suggestedQuestions"]) >= 1
    assert "LGPD" in dados["disclaimer"]


def test_resumo_detecta_alerta_ocupacao_alta_e_status_perigo(cliente):
    headers = entrar(cliente, "dir@exemplo.com")
    snapshot = _snapshot_basico(
        kpis=[
            {"label": "Taxa de ocupação", "value": "94,2%", "status": "ok"},
            {"label": "Leitos impedidos", "value": 18, "status": "perigo"},
            {"label": "Taxa de suspensão cirúrgica", "value": "24%", "status": "alerta"},
        ]
    )
    resp = cliente.post(
        "/api/dara/analisar",
        headers=headers,
        json={"question": "Há pontos críticos agora?", "mode": "resumo", "snapshot": snapshot},
    )
    assert resp.status_code == 200
    dados = resp.json()
    assert dados["status"] == "alerta"
    assert len(dados["alerts"]) >= 3
    texto_alertas = " ".join(dados["alerts"]).lower()
    assert "94,2%" in texto_alertas
    assert "impedidos" in texto_alertas
    assert "suspensão" in texto_alertas


def test_explicar_grafico_com_focused_chart(cliente):
    headers = entrar(cliente, "admin@exemplo.com")
    focused = {
        "chartTitle": "Evolução da ocupação (7 dias)",
        "chartType": "linha",
        "pointsCount": 7,
        "xRange": ["18/12", "24/12"],
        "metrics": [
            {
                "name": "Ocupação (%)",
                "min": 79.0,
                "max": 93.5,
                "avg": 86.2,
                "last": 93.5,
                "topItems": [
                    {"label": "UTI Adulto", "value": 96},
                    {"label": "Clínica Médica", "value": 92},
                ],
            }
        ],
        "notes": "Meta institucional de 80% a 85%.",
    }
    resp = cliente.post(
        "/api/dara/analisar",
        headers=headers,
        json={
            "question": "Explique este gráfico",
            "mode": "explicar_grafico",
            "snapshot": _snapshot_basico(),
            "focusedChart": focused,
        },
    )
    assert resp.status_code == 200
    dados = resp.json()
    assert "Evolução da ocupação (7 dias)" in dados["headline"]
    joined = " ".join(dados["highlights"])
    assert "alta" in joined.lower()
    assert "93.5" in joined
    assert "79" in joined
    assert "86.2" in joined
    assert "UTI Adulto" in joined


@pytest.mark.parametrize(
    "pergunta,esperado",
    [
        ("Como funciona a importação do SMSRio e e-SUS?", "smsrio"),
        ("O que significa o BMH na Gestão de Leitos?", "bmh"),
        ("Como acompanhar itens vencidos no SAPC?", "sapc"),
    ],
)
def test_modo_duvida_conhecimento_funcional(cliente, pergunta, esperado):
    headers = entrar(cliente, "dir@exemplo.com")
    resp = cliente.post(
        "/api/dara/analisar",
        headers=headers,
        json={"question": pergunta, "mode": "duvida", "snapshot": _snapshot_basico()},
    )
    assert resp.status_code == 200
    dados = resp.json()
    assert esperado in (dados["headline"] + " " + dados["summary"]).lower()


@pytest.mark.parametrize("chave_proibida", ["cpf", "prontuario", "busca", "paciente", "cns", "email"])
def test_bloqueio_lgpd_chave_proibida_em_filters(cliente, chave_proibida):
    headers = entrar(cliente, "admin@exemplo.com")
    snapshot = _snapshot_basico(filters={chave_proibida: "valor"})
    resp = cliente.post(
        "/api/dara/analisar",
        headers=headers,
        json={"question": "Resumo", "mode": "resumo", "snapshot": snapshot},
    )
    assert resp.status_code == 422


def test_bloqueio_lgpd_campo_extra_em_snapshot(cliente):
    headers = entrar(cliente, "admin@exemplo.com")
    snapshot = _snapshot_basico(pacientes=[{"nome": "Fulano"}])
    resp = cliente.post(
        "/api/dara/analisar",
        headers=headers,
        json={"question": "Resumo", "mode": "resumo", "snapshot": snapshot},
    )
    assert resp.status_code == 422


@pytest.mark.parametrize(
    "payload_mod",
    [
        {"question": "Verifique o CPF 123.456.789-01 na fila"},
        {"question": "Paciente com CNS 700001234567890 aguardando"},
        {"question": "Contato maria.silva@hospital.gov.br"},
        {"question": "Token eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.abc1234567890"},
    ],
)
def test_bloqueio_lgpd_padroes_sensiveis_na_pergunta(cliente, payload_mod):
    headers = entrar(cliente, "admin@exemplo.com")
    body = {"question": "Resumo", "mode": "resumo", "snapshot": _snapshot_basico()}
    body.update(payload_mod)
    resp = cliente.post("/api/dara/analisar", headers=headers, json=body)
    assert resp.status_code == 422


def test_bloqueio_lgpd_padrao_sensivel_em_kpi(cliente):
    headers = entrar(cliente, "admin@exemplo.com")
    snapshot = _snapshot_basico(
        kpis=[{"label": "Paciente 12345678901", "value": 1, "status": "ok"}]
    )
    resp = cliente.post(
        "/api/dara/analisar",
        headers=headers,
        json={"question": "Resumo", "mode": "resumo", "snapshot": snapshot},
    )
    assert resp.status_code == 422


def test_webhook_fallback_gracioso(cliente, monkeypatch):
    headers = entrar(cliente, "admin@exemplo.com")
    monkeypatch.setattr(
        dara,
        "get_settings",
        lambda: Settings(dara_mode="webhook", dara_webhook_url="http://127.0.0.1:9/dara", dara_timeout_sec=1),
    )

    def _falha(*args, **kwargs):
        raise urllib.error.URLError("indisponível")

    monkeypatch.setattr(dara.urllib.request, "urlopen", _falha)

    saude = cliente.get("/api/dara/saude", headers=headers)
    assert saude.status_code == 200
    assert saude.json() == {"ok": True, "mode": "webhook", "configured": True}

    resp = cliente.post(
        "/api/dara/analisar",
        headers=headers,
        json={"question": "Resumo da tela", "mode": "resumo", "snapshot": _snapshot_basico()},
    )
    assert resp.status_code == 200
    dados = resp.json()
    assert dados["mode"] == "mock"
    assert "webhook indisponível" in dados["disclaimer"].lower()



def test_llm_provedor_compativel_base_url(cliente, monkeypatch):
    headers = entrar(cliente, "admin@exemplo.com")
    capturado = {}

    monkeypatch.setattr(
        dara,
        "get_settings",
        lambda: Settings(
            dara_mode="gemini",
            dara_api_key="chave-ficticia-teste",
            dara_base_url="https://generativelanguage.googleapis.com/v1beta/openai",
            dara_model="gemini-2.5-flash",
            dara_timeout_sec=5,
        ),
    )

    class _FakeResp:
        def __enter__(self):
            return self

        def __exit__(self, *args):
            return False

        def read(self):
            import json

            payload = {
                "choices": [
                    {
                        "message": {
                            "content": '```json\n{"status":"ok","mode":"llm","headline":"Tudo certo nos leitos","summary":"A ocupação está dentro da meta.","highlights":["Ocupação em 82,5%"],"alerts":[],"suggestedQuestions":["Como estão os impedidos?"]}\n```'
                        }
                    }
                ]
            }
            return json.dumps(payload).encode("utf-8")

    def _fake_urlopen(req, timeout=None):
        capturado["url"] = req.full_url
        capturado["auth"] = req.get_header("Authorization")
        return _FakeResp()

    monkeypatch.setattr(dara.urllib.request, "urlopen", _fake_urlopen)

    resp = cliente.post(
        "/api/dara/analisar",
        headers=headers,
        json={"question": "Resumo executivo", "mode": "resumo", "snapshot": _snapshot_basico()},
    )
    assert resp.status_code == 200
    dados = resp.json()
    assert dados["mode"] == "llm"
    assert dados["headline"] == "Tudo certo nos leitos"
    assert capturado["url"] == "https://generativelanguage.googleapis.com/v1beta/openai/chat/completions"
    assert capturado["auth"] == "Bearer chave-ficticia-teste"
