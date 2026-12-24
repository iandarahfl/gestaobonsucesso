"""Assistente Dara: análise executiva de indicadores agregados com proteção LGPD."""

from __future__ import annotations

import json
import re
import unicodedata
import urllib.error
import urllib.request
from typing import Any, Literal

from fastapi import APIRouter, Depends
from pydantic import BaseModel, ConfigDict, Field, model_validator

from .. import models as m
from ..config import Settings, get_settings
from ..deps import usuario_atual

router = APIRouter(prefix="/api/dara", tags=["dara"])

CHAVES_PROIBIDAS = frozenset({
    "busca",
    "nome",
    "paciente",
    "prontuario",
    "cns",
    "cpf",
    "rg",
    "telefone",
    "telefones",
    "email",
    "endereco",
    "bairro",
    "token",
    "senha",
    "authorization",
    "observacao",
    "observacoes",
    "itens",
    "pacientes",
    "registros",
    "passagens",
    "lista",
    "medico_solicitante",
    "reserva_paciente",
})

_RE_CPF_FMT = re.compile(r"\b\d{3}\.\d{3}\.\d{3}-\d{2}\b")
_RE_CPF_NUM = re.compile(r"(?<!\d)\d{11}(?!\d)")
_RE_CNS_FMT = re.compile(r"\b\d{3}\s\d{4}\s\d{4}\s\d{4}\b")
_RE_CNS_NUM = re.compile(r"(?<!\d)\d{15}(?!\d)")
_RE_EMAIL = re.compile(r"\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b")
_RE_JWT = re.compile(r"\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\b")
_RE_NUMERO = re.compile(r"-?\d+(?:[.,]\d+)?")

DISCLAIMER_PADRAO = (
    "Análise gerada exclusivamente a partir dos indicadores agregados visíveis na tela atual, "
    "sem dados identificáveis de pacientes (LGPD). Confirme decisões assistenciais nos relatórios oficiais."
)


def _normalizar_texto(texto: str) -> str:
    nfkd = unicodedata.normalize("NFKD", texto)
    sem_acento = "".join(c for c in nfkd if not unicodedata.combining(c))
    return sem_acento.lower().strip()


def _contem_dado_sensivel(texto: str) -> str | None:
    if _RE_JWT.search(texto):
        return "token JWT"
    if _RE_EMAIL.search(texto):
        return "endereço de e-mail"
    if _RE_CNS_FMT.search(texto) or _RE_CNS_NUM.search(texto):
        return "número de CNS"
    if _RE_CPF_FMT.search(texto) or _RE_CPF_NUM.search(texto):
        return "número de CPF"
    return None


def _varrer_strings_lgpd(valor: Any, caminho: str = "payload") -> None:
    if isinstance(valor, str):
        motivo = _contem_dado_sensivel(valor)
        if motivo:
            raise ValueError(
                f"Conteúdo bloqueado por proteção LGPD ({motivo} detectado em {caminho})."
            )
    elif isinstance(valor, dict):
        for k, v in valor.items():
            _varrer_strings_lgpd(str(k), f"{caminho}.{k}")
            _varrer_strings_lgpd(v, f"{caminho}.{k}")
    elif isinstance(valor, (list, tuple)):
        for i, item in enumerate(valor):
            _varrer_strings_lgpd(item, f"{caminho}[{i}]")


def _validar_chaves_filtros(filters: dict[str, Any]) -> None:
    for chave in filters:
        norm = _normalizar_texto(chave)
        partes = [p for p in re.split(r"[^a-z0-9]+", norm) if p]
        if norm in CHAVES_PROIBIDAS or any(p in CHAVES_PROIBIDAS for p in partes):
            raise ValueError(
                f"Filtro '{chave}' bloqueado por proteção LGPD: não envie campos de busca ou dados identificáveis."
            )


class DaraKpiItem(BaseModel):
    model_config = ConfigDict(extra="forbid")

    label: str = Field(..., min_length=1, max_length=160)
    value: str | int | float | None = None
    unit: str | None = Field(default=None, max_length=32)
    variation: str | int | float | None = None
    status: Literal["ok", "alerta", "perigo", "info", "neutro"] | None = None


class DaraTopItem(BaseModel):
    model_config = ConfigDict(extra="forbid")

    label: str = Field(..., min_length=1, max_length=160)
    value: float | int


class DaraSeriesMetric(BaseModel):
    model_config = ConfigDict(extra="forbid")

    name: str = Field(..., min_length=1, max_length=160)
    min: float | None = None
    max: float | None = None
    avg: float | None = None
    last: float | None = None
    total: float | None = None
    topItems: list[DaraTopItem] = Field(default_factory=list, max_length=15)


DaraChartType = Literal["linha", "barras", "rosca", "matriz", "faixas", "tabela_agregada"]


class DaraSeriesSummary(BaseModel):
    model_config = ConfigDict(extra="forbid")

    chartTitle: str = Field(..., min_length=1, max_length=200)
    chartType: DaraChartType = "linha"
    pointsCount: int = Field(default=0, ge=0)
    xRange: tuple[str, str] | None = None
    metrics: list[DaraSeriesMetric] = Field(default_factory=list, max_length=12)
    notes: str | None = Field(default=None, max_length=400)


class DaraSnapshot(BaseModel):
    model_config = ConfigDict(extra="forbid")

    route: str = Field(..., min_length=1, max_length=200)
    screenTitle: str = Field(..., min_length=1, max_length=200)
    tab: str | None = Field(default=None, max_length=120)
    filters: dict[str, str | int | float | bool | list[str]] = Field(default_factory=dict)
    kpis: list[DaraKpiItem] = Field(default_factory=list, max_length=30)
    seriesSummary: list[DaraSeriesSummary] = Field(default_factory=list, max_length=12)
    updatedAt: str = Field(..., min_length=1, max_length=64)

    @model_validator(mode="after")
    def _checar_filtros(self) -> "DaraSnapshot":
        _validar_chaves_filtros(self.filters)
        return self


class DaraAnaliseRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    question: str = Field(..., min_length=1, max_length=1000)
    mode: Literal["resumo", "explicar_grafico", "duvida", "diagnostico"] = "resumo"
    snapshot: DaraSnapshot
    focusedChart: DaraSeriesSummary | None = None

    @model_validator(mode="after")
    def _checar_lgpd(self) -> "DaraAnaliseRequest":
        _varrer_strings_lgpd(self.model_dump(mode="python"))
        return self


class DaraAnaliseResponse(BaseModel):
    status: Literal["idle", "alerta", "ok"]
    mode: Literal["mock", "webhook", "llm"]
    headline: str
    summary: str
    highlights: list[str]
    alerts: list[str]
    suggestedQuestions: list[str]
    disclaimer: str


def _resolver_modo(settings: Settings) -> tuple[Literal["mock", "webhook", "openai"], bool]:
    modo = (settings.dara_mode or "mock").strip().lower()
    if modo == "webhook" and settings.dara_webhook_url and settings.dara_webhook_url.strip():
        return "webhook", True
    if modo in ("openai", "llm", "gemini", "groq", "deepseek") and settings.dara_api_key and settings.dara_api_key.strip():
        return "openai", True
    return "mock", False


def _normalizar_url_chat(base_url: str | None) -> str:
    url = (base_url or "https://api.openai.com/v1/chat/completions").strip().rstrip("/")
    if not url:
        return "https://api.openai.com/v1/chat/completions"
    if not url.endswith("/chat/completions"):
        url = f"{url}/chat/completions"
    return url


def _extrair_json_llm(conteudo: str) -> dict[str, Any]:
    texto = conteudo.strip()
    if texto.startswith("```"):
        texto = re.sub(r"^```(?:json)?\s*", "", texto)
        texto = re.sub(r"\s*```$", "", texto)
    return json.loads(texto)


def _extrair_numero(valor: str | int | float | None) -> float | None:
    if isinstance(valor, (int, float)) and not isinstance(valor, bool):
        return float(valor)
    if isinstance(valor, str):
        limpo = valor.strip().replace("\u00a0", " ")
        if "." in limpo and "," in limpo:
            limpo = limpo.replace(".", "").replace(",", ".")
        elif "," in limpo:
            limpo = limpo.replace(",", ".")
        m_num = _RE_NUMERO.search(limpo)
        if m_num:
            try:
                return float(m_num.group(0))
            except ValueError:
                return None
    return None


def _fmt_num(valor: float | int) -> str:
    if isinstance(valor, int) or float(valor).is_integer():
        return str(int(valor))
    return f"{valor:.1f}".rstrip("0").rstrip(".")


def _formatar_valor_kpi(kpi: DaraKpiItem) -> str:
    if kpi.value is not None and str(kpi.value).strip() != "":
        texto = str(kpi.value).strip()
        if kpi.unit and kpi.unit not in texto:
            return f"{texto}{kpi.unit}" if kpi.unit == "%" else f"{texto} {kpi.unit}"
        return texto
    return "N/D"


def _detectar_alertas_kpis(kpis: list[DaraKpiItem], route: str) -> tuple[list[str], bool]:
    alertas: list[str] = []
    critico = False
    rota_norm = _normalizar_texto(route)

    for kpi in kpis:
        label_norm = _normalizar_texto(kpi.label)
        status_norm = _normalizar_texto(kpi.status or "")
        num = _extrair_numero(kpi.value)
        val_fmt = _formatar_valor_kpi(kpi)
        adicionado = False

        if "ocupacao" in label_norm and num is not None:
            if num > 90:
                alertas.append(
                    f"Taxa de ocupação crítica em {val_fmt} ({kpi.label}), acima do teto operacional de 85%."
                )
                critico = True
                adicionado = True
            elif num > 85:
                alertas.append(
                    f"Taxa de ocupação elevada em {val_fmt} ({kpi.label}), acima da meta hospitalar de 80%–85%."
                )
                critico = True
                adicionado = True
            elif num < 75:
                alertas.append(
                    f"Taxa de ocupação abaixo da faixa ideal em {val_fmt} ({kpi.label}; meta 80%–85%)."
                )
                adicionado = True

        elif "suspens" in label_norm and ("taxa" in label_norm or "%" in val_fmt or kpi.unit == "%") and num is not None:
            if num > 20:
                alertas.append(
                    f"Taxa de suspensão cirúrgica elevada em {val_fmt} ({kpi.label}), acima do limite de 20%."
                )
                critico = True
                adicionado = True

        elif any(t in label_norm for t in ("vencid", "ruptura", "zerad")) and num is not None and num > 0:
            alertas.append(f"Atenção no estoque SAPC: {kpi.label} registra {val_fmt}.")
            critico = True
            adicionado = True

        elif (
            ("importa" in rota_norm or any(t in label_norm for t in ("atrasad", "desatualiz", "falha", "erro")))
            and any(t in label_norm for t in ("atrasad", "desatualiz", "falha", "erro", "pendente"))
            and num is not None
            and num > 0
        ):
            alertas.append(f"Atualização de dados pendente: {kpi.label} indica {val_fmt}.")
            critico = True
            adicionado = True

        if not adicionado and status_norm == "perigo":
            alertas.append(f"Indicador crítico: {kpi.label} está em {val_fmt}.")
            critico = True
        elif not adicionado and status_norm == "alerta":
            alertas.append(f"Indicador em atenção: {kpi.label} está em {val_fmt}.")

    return alertas, critico


def _inferir_tendencia_metrica(metrica: DaraSeriesMetric) -> str | None:
    if metrica.last is None or metrica.avg is None:
        return None
    base = abs(metrica.avg) if metrica.avg != 0 else 1.0
    diff = (metrica.last - metrica.avg) / base
    if diff > 0.05:
        return "alta (último valor acima da média)"
    if diff < -0.05:
        return "queda (último valor abaixo da média)"
    return "estável (último valor próximo da média)"


def _perguntas_sugeridas(route: str, tab: str | None, tem_alertas: bool) -> list[str]:
    r = _normalizar_texto(f"{route} {tab or ''}")
    if "leito" in r:
        base = [
            "Quais setores mais pressionam a taxa de ocupação atual?",
            "Como estão os leitos impedidos em relação à meta de 80%–85%?",
            "Explique a tendência do censo nos últimos registros.",
        ]
    elif "centro" in r or "cirurg" in r:
        base = [
            "Quais fatores mais contribuem para a taxa de suspensão cirúrgica?",
            "Qual especialidade apresenta maior volume ou atraso na fila?",
            "Como interpretar os indicadores do Centro Cirúrgico nesta aba?",
        ]
    elif "sapc" in r or "farmac" in r or "estoque" in r:
        base = [
            "Quais itens vencidos ou em ruptura exigem reposição imediata?",
            "Como priorizar a conferência de lotes críticos no SAPC?",
            "Explique os principais desvios de estoque exibidos na tela.",
        ]
    elif "importa" in r:
        base = [
            "Quais relatórios do SMSRio ou e-SUS estão atrasados?",
            "Como atualizar o BMH e os relatórios periódicos no sistema?",
            "Qual o impacto de uma importação desatualizada nos painéis?",
        ]
    else:
        base = [
            "Quais são os principais pontos de atenção desta tela?",
            "Explique o gráfico principal exibido no painel.",
            "Como os filtros ativos influenciam estes indicadores?",
        ]
    if tem_alertas:
        base[0] = "Qual ação imediata devo priorizar diante dos alertas atuais?"
    return base[:3]


def _responder_duvida_sistema(req: DaraAnaliseRequest, alertas: list[str], critico: bool) -> DaraAnaliseResponse:
    q = _normalizar_texto(req.question)
    highlights: list[str] = []

    if any(k in q for k in ("smsrio", "e-sus", "esus", "importa", "atrasad", "relatorio")):
        headline = "Sobre a importação de relatórios"
        summary = (
            "As importações reúnem os arquivos exportados do SMSRio, e-SUS, BMH e planilhas do SAPC lá na tela "
            "Importações. Você pode arrastar vários arquivos de uma vez sem abrir no Excel — quando algum relatório "
            "passa do prazo, eu sinalizo aqui para manter os painéis em dia."
        )
        highlights = [
            "SMSRio e e-SUS alimentam fila cirúrgica, produção do centro cirúrgico e censo de leitos.",
            "Se algum relatório ficar desatualizado, ele aparece em destaque no checklist de hoje.",
            "Arquivos reenviados do mesmo período são atualizados automaticamente, sem duplicar dados.",
        ]
    elif any(k in q for k in ("bmh", "leito", "ocupacao", "impedido")):
        headline = "Como funciona o BMH e a Gestão de Leitos"
        summary = (
            "O BMH (Boletim de Movimentação Hospitalar) e o censo acompanham os leitos instalados, operacionais, "
            "ocupados, livres e impedidos. Aqui no Gestão HGB, a nossa meta de referência para a taxa de ocupação "
            "é de 80% a 85% sobre os leitos operacionais."
        )
        highlights = [
            "Leitos operacionais = instalados menos impedidos (reservados continuam operacionais).",
            "Acima de 85% indica sobrecarga assistencial; abaixo de 75% pode sinalizar ociosidade ou bloqueios.",
            "Use os filtros de andar e setor para enxergar rapidamente onde está o gargalo.",
        ]
    elif any(k in q for k in ("sapc", "estoque", "vencid", "farmac", "lote")):
        headline = "Acompanhamento de prontidão e validade no SAPC"
        summary = (
            "No módulo SAPC acompanhamos a prontidão pré-operatória (risco cirúrgico, exames e consultas) e a "
            "validade de cada item. Quando algo vence ou está perto do prazo, o sistema destaca para a equipe agir "
            "antes de o paciente perder a janela cirúrgica."
        )
        highlights = [
            "Itens vencidos voltam a aparecer como pendentes e recebem alerta prioritário.",
            "Os filtros por especialidade recortam automaticamente os KPIs que eu analiso aqui.",
            "A aba Controle de exames permite dar baixa em lote nos exames realizados.",
        ]
    elif any(k in q for k in ("lgpd", "privacidade", "paciente", "cpf", "cns", "direcao", "perfil")):
        headline = "Privacidade e proteção LGPD"
        summary = (
            "Pode ficar tranquilo: eu sigo a LGPD à risca. Só recebo indicadores agregados e resumos numéricos "
            "dos gráficos — nomes de pacientes, prontuários, CNS, CPF, buscas livres e tokens são bloqueados "
            "automaticamente antes mesmo de sair do navegador e validados de novo no servidor."
        )
        highlights = [
            "O perfil Direção vê apenas indicadores consolidados, sem identificação nominal.",
            "Qualquer tentativa de envio de CPF, CNS, e-mail ou campo de busca é bloqueada (HTTP 422).",
        ]
    elif "filtro" in q:
        filtros_ativos = (
            ", ".join(f"{k}={v}" for k, v in req.snapshot.filters.items())
            if req.snapshot.filters
            else "nenhum filtro extra"
        )
        headline = "Como os filtros funcionam comigo"
        summary = (
            "Tudo o que você filtra na tela — período, setor, andar ou especialidade — já vem automaticamente "
            f"no meu contexto (exceto busca por nome/prontuário). Agora estou olhando com: {filtros_ativos}."
        )
        highlights = [
            "Sempre que mudar o período ou especialidade, pode me pedir um novo resumo para comparar.",
            "Os filtros ativos aparecem no cabeçalho da tela e podem ser limpos em um clique.",
        ]
    else:
        headline = f"Como aproveitar a tela {req.snapshot.screenTitle}"
        summary = (
            f"Você está em {req.snapshot.screenTitle}. Por aqui, posso resumir os números principais, "
            "apontar o que merece atenção imediata ou explicar qualquer gráfico — é só clicar em "
            "\"Explicar gráfico\" no canto do painel ou me perguntar diretamente."
        )
        highlights = [
            f"Já estou acompanhando {len(req.snapshot.kpis)} indicador(es) e {len(req.snapshot.seriesSummary)} gráfico(s) desta tela.",
            "Dica: passe o mouse no ícone 'i' dos cards para ver a fórmula exata de cada indicador.",
            "Se quiser, me pergunte sobre BMH, importação do SMSRio/e-SUS, SAPC ou regras de LGPD.",
        ]

    return DaraAnaliseResponse(
        status="alerta" if critico else "ok",
        mode="mock",
        headline=headline,
        summary=summary,
        highlights=highlights,
        alerts=alertas,
        suggestedQuestions=_perguntas_sugeridas(req.snapshot.route, req.snapshot.tab, bool(alertas)),
        disclaimer=DISCLAIMER_PADRAO,
    )


def _explicar_grafico_deterministico(
    req: DaraAnaliseRequest, chart: DaraSeriesSummary, alertas: list[str], critico: bool
) -> DaraAnaliseResponse:
    highlights: list[str] = []
    if chart.xRange:
        highlights.append(f"Recorte observado: de {chart.xRange[0]} até {chart.xRange[1]} ({chart.pointsCount} pontos).")
    elif chart.pointsCount:
        highlights.append(f"Analisei {chart.pointsCount} pontos neste gráfico ({chart.chartType}).")

    resumo_metricas: list[str] = []
    for metrica in chart.metrics[:4]:
        tendencia = _inferir_tendencia_metrica(metrica)
        detalhes: list[str] = []
        if metrica.max is not None:
            detalhes.append(f"pico em {_fmt_num(metrica.max)}")
        if metrica.min is not None:
            detalhes.append(f"mínimo em {_fmt_num(metrica.min)}")
        if metrica.avg is not None:
            detalhes.append(f"média de {_fmt_num(metrica.avg)}")
        if metrica.last is not None:
            detalhes.append(f"último ponto em {_fmt_num(metrica.last)}")
        if metrica.total is not None and metrica.avg is None:
            detalhes.append(f"total de {_fmt_num(metrica.total)}")

        if detalhes:
            linha = f"{metrica.name}: {', '.join(detalhes)}."
            if tendencia:
                linha += f" Tendência de {tendencia}."
            highlights.append(linha)
            resumo_metricas.append(f"{metrica.name} ({', '.join(detalhes[:3])})")

        if metrica.topItems:
            tops = ", ".join(f"{t.label} ({_fmt_num(t.value)})" for t in metrica.topItems[:3])
            highlights.append(f"Quem mais puxa {metrica.name}: {tops}.")

    if chart.notes:
        highlights.append(f"Nota do painel: {chart.notes}")

    partes_resumo = [f"Dei uma olhada no gráfico \"{chart.chartTitle}\" aqui em {req.snapshot.screenTitle}."]
    if chart.xRange:
        partes_resumo.append(f"Ele cobre de {chart.xRange[0]} a {chart.xRange[1]}.")
    if resumo_metricas:
        partes_resumo.append(f"No geral, o que chama atenção é {'; '.join(resumo_metricas[:2])}.")
    elif chart.metrics and chart.metrics[0].topItems:
        lider = chart.metrics[0].topItems[0]
        partes_resumo.append(f"O maior destaque fica em {lider.label}, com {_fmt_num(lider.value)}.")

    return DaraAnaliseResponse(
        status="alerta" if critico else "ok",
        mode="mock",
        headline=f"Leitura do gráfico: {chart.chartTitle}",
        summary=" ".join(partes_resumo),
        highlights=highlights or ["Este gráfico ainda não tem pontos numéricos suficientes para detalhar tendências."],
        alerts=alertas,
        suggestedQuestions=_perguntas_sugeridas(req.snapshot.route, req.snapshot.tab, bool(alertas)),
        disclaimer=DISCLAIMER_PADRAO,
    )


def _eh_pergunta_duvida(texto: str) -> bool:
    q = _normalizar_texto(texto)
    gatilhos = (
        "como funciona",
        "como usar",
        "como interpretar",
        "como acompanhar",
        "como priorizar",
        "o que e ",
        "o que significa",
        "como importar",
        "como atualizar",
        "rotina diaria",
        "smsrio",
        "e-sus",
        "esus",
        "bmh",
        "sapc",
        "lgpd",
        "privacidade",
        "duvida",
        "ajuda",
    )
    return any(g in q for g in gatilhos)


def _eh_pergunta_grafico(texto: str) -> bool:
    q = _normalizar_texto(texto)
    return any(k in q for k in ("grafico", "tendencia", "evolucao", "serie", "censo nos ultimos"))


def _eh_pergunta_diagnostico(texto: str) -> bool:
    q = _normalizar_texto(texto)
    return any(k in q for k in ("alerta", "prioriz", "atencao", "critico", "gargalo", "desvio", "acao imediata", "impedido"))


def _eh_saudacao(texto: str) -> bool:
    q = _normalizar_texto(texto)
    limpo = re.sub(r"[!?.,;:]+", "", q).strip()
    saudacoes = (
        "oi",
        "ola",
        "bom dia",
        "boa tarde",
        "boa noite",
        "e ai",
        "opa",
        "tudo bem",
        "tudo bom",
        "obrigado",
        "obrigada",
        "valeu",
        "quem e voce",
        "quem e vc",
    )
    return limpo in saudacoes or any(limpo.startswith(s + " ") and len(limpo) <= 28 for s in saudacoes)


def _responder_saudacao(req: DaraAnaliseRequest, alertas: list[str]) -> DaraAnaliseResponse:
    q = _normalizar_texto(req.question)
    snap = req.snapshot
    if any(k in q for k in ("obrigad", "valeu")):
        headline = "Por nada! Sempre à disposição"
        summary = (
            f"Fico feliz em ajudar! Se quiser explorar algum outro indicador aqui em {snap.screenTitle} "
            "ou navegar para outra tela, é só me chamar."
        )
    elif "quem e" in q:
        headline = "Prazer, eu sou a Dara!"
        summary = (
            "Sou a assistente analítica do Gestão HGB. Leio apenas os indicadores agregados e gráficos "
            "da tela em que você está (sempre respeitando a LGPD) para gerar resumos executivos, "
            "apontar prioridades e tirar dúvidas sobre o sistema."
        )
    else:
        headline = "Olá! Como posso ajudar?"
        aviso_breve = (
            f" Notei {len(alertas)} ponto(s) que vale a pena conferir aqui em {snap.screenTitle} — quer que eu detalhe?"
            if alertas
            else f" Estou acompanhando a tela {snap.screenTitle} com você. Por onde quer começar?"
        )
        summary = f"Oi! Sou a Dara, assistente do Gestão HGB.{aviso_breve}"

    return DaraAnaliseResponse(
        status="idle",
        mode="mock",
        headline=headline,
        summary=summary,
        highlights=[],
        alerts=[],
        suggestedQuestions=_perguntas_sugeridas(snap.route, snap.tab, bool(alertas)),
        disclaimer=DISCLAIMER_PADRAO,
    )


def _responder_diagnostico_prioridades(
    req: DaraAnaliseRequest, alertas: list[str], critico: bool
) -> DaraAnaliseResponse:
    snap = req.snapshot
    aba_txt = f" ({snap.tab})" if snap.tab else ""

    if not alertas:
        return DaraAnaliseResponse(
            status="ok",
            mode="mock",
            headline=f"Sem alertas críticos em {snap.screenTitle}",
            summary=(
                f"Revisei os {len(snap.kpis)} indicadores de {snap.screenTitle}{aba_txt} e não encontrei "
                "nenhum desvio crítico agora. Tudo está dentro dos parâmetros esperados."
            ),
            highlights=[
                "Continue acompanhando as importações diárias para manter o painel atualizado.",
                "Se quiser aprofundar, filtre por especialidade, setor ou período e peça um novo diagnóstico.",
            ],
            alerts=[],
            suggestedQuestions=_perguntas_sugeridas(snap.route, snap.tab, False),
            disclaimer=DISCLAIMER_PADRAO,
        )

    acoes: list[str] = []
    for i, al in enumerate(alertas[:4], start=1):
        al_norm = _normalizar_texto(al)
        if "ocupacao" in al_norm:
            acoes.append(f"Prioridade {i}: revisar giro de leitos, altas previstas e bloqueios na Gestão de Leitos.")
        elif "suspens" in al_norm:
            acoes.append(f"Prioridade {i}: abrir a aba Suspensas no Centro Cirúrgico para atacar os principais motivos.")
        elif "importa" in al_norm or "atualizacao" in al_norm or "desatualiz" in al_norm or "pendente" in al_norm:
            acoes.append(f"Prioridade {i}: acessar Importações e enviar os relatórios em atraso do SMSRio/e-SUS.")
        elif "sapc" in al_norm or "vencid" in al_norm:
            acoes.append(f"Prioridade {i}: filtrar itens vencidos/vencendo no SAPC para regularizar a prontidão.")
        else:
            acoes.append(f"Prioridade {i}: investigar o indicador sinalizado — {al}")

    return DaraAnaliseResponse(
        status="alerta" if critico or alertas else "ok",
        mode="mock",
        headline=f"Plano de ação: {len(alertas)} prioridade(s) em {snap.screenTitle}",
        summary=(
            f"Se eu tivesse que priorizar agora em {snap.screenTitle}{aba_txt}, começaria por: {alertas[0]} "
            + (f"Além disso, há mais {len(alertas) - 1} ponto(s) no radar logo abaixo." if len(alertas) > 1 else "")
        ).strip(),
        highlights=acoes,
        alerts=alertas,
        suggestedQuestions=_perguntas_sugeridas(snap.route, snap.tab, True),
        disclaimer=DISCLAIMER_PADRAO,
    )


def _analisar_deterministico(req: DaraAnaliseRequest, nota_fallback: str | None = None) -> DaraAnaliseResponse:
    snap = req.snapshot
    alertas, critico = _detectar_alertas_kpis(snap.kpis, snap.route)

    # 1. Saudações e conversa leve (não joga o relatório de alertas em cima do usuário)
    if _eh_saudacao(req.question):
        resp = _responder_saudacao(req, alertas)
        if nota_fallback:
            resp.disclaimer = f"{nota_fallback} {resp.disclaimer}"
        return resp

    # 2. Explicação de gráfico (com mensagem clara se a tela atual não tiver gráficos)
    if req.mode == "explicar_grafico" or (req.mode == "duvida" and _eh_pergunta_grafico(req.question)):
        chart = req.focusedChart or (snap.seriesSummary[0] if snap.seriesSummary else None)
        if chart is not None:
            resp = _explicar_grafico_deterministico(req, chart, alertas, critico)
            if nota_fallback:
                resp.disclaimer = f"{nota_fallback} {resp.disclaimer}"
            return resp
        resp = DaraAnaliseResponse(
            status="ok",
            mode="mock",
            headline=f"Sem gráficos nesta aba de {snap.screenTitle}",
            summary=(
                f"Aqui em {snap.screenTitle} não há um gráfico de série carregado no momento — esta visão "
                "mostra os indicadores consolidados. Abra Fila Cirúrgica, Centro Cirúrgico ou Gestão de Leitos "
                "e clique em \"Explicar gráfico\" no canto de qualquer painel que eu traduzo os dados para você!"
            ),
            highlights=[
                f"Indicadores disponíveis nesta tela: {len(snap.kpis)}.",
                "Você também pode pedir um resumo executivo ou o plano de prioridades desta tela.",
            ],
            alerts=[],
            suggestedQuestions=_perguntas_sugeridas(snap.route, snap.tab, bool(alertas)),
            disclaimer=f"{nota_fallback} {DISCLAIMER_PADRAO}" if nota_fallback else DISCLAIMER_PADRAO,
        )
        return resp

    # 3. Dúvidas funcionais / como usar o sistema (sempre respeita mode == "duvida" quando for dúvida real)
    if (
        (req.mode == "duvida" and (_eh_pergunta_duvida(req.question) or (not _eh_pergunta_diagnostico(req.question) and not _eh_pergunta_grafico(req.question))))
        or (req.mode == "resumo" and _eh_pergunta_duvida(req.question))
    ):
        resp = _responder_duvida_sistema(req, alertas, critico)
        if nota_fallback:
            resp.disclaimer = f"{nota_fallback} {resp.disclaimer}"
        return resp

    # 4. Diagnóstico / plano de prioridades
    if req.mode == "diagnostico" or _eh_pergunta_diagnostico(req.question):
        resp = _responder_diagnostico_prioridades(req, alertas, critico)
        if nota_fallback:
            resp.disclaimer = f"{nota_fallback} {resp.disclaimer}"
        return resp

    # 5. Resumo executivo dos indicadores da tela
    highlights: list[str] = []
    for kpi in snap.kpis[:6]:
        val_fmt = _formatar_valor_kpi(kpi)
        complemento = f" ({kpi.variation})" if kpi.variation not in (None, "") else ""
        highlights.append(f"{kpi.label}: {val_fmt}{complemento}.")

    for serie in snap.seriesSummary[:3]:
        if serie.metrics:
            m0 = serie.metrics[0]
            if m0.topItems:
                lider = m0.topItems[0]
                highlights.append(f"Em \"{serie.chartTitle}\", quem lidera é {lider.label} ({_fmt_num(lider.value)}).")
            elif m0.last is not None and m0.avg is not None:
                tendencia = _inferir_tendencia_metrica(m0)
                highlights.append(
                    f"Em \"{serie.chartTitle}\" ({m0.name}): último valor em {_fmt_num(m0.last)} frente à média de {_fmt_num(m0.avg)}"
                    + (f" — {tendencia}." if tendencia else ".")
                )

    aba_txt = f" ({snap.tab})" if snap.tab else ""
    headline = f"Resumo executivo — {snap.screenTitle}{aba_txt}"

    filtros_txt = (
        f" Recorte com filtros ativos ({', '.join(f'{k}: {v}' for k, v in snap.filters.items())})."
        if snap.filters
        else ""
    )
    if snap.kpis:
        resumo_kpis = ", ".join(f"{k.label} em {_formatar_valor_kpi(k)}" for k in snap.kpis[:3])
        if alertas:
            summary = (
                f"Aqui está o panorama de {snap.screenTitle}{aba_txt}: os destaques principais são {resumo_kpis}. "
                f"Também identifiquei {len(alertas)} alerta(s) que deixei listados abaixo para acompanhar.{filtros_txt}"
            )
        else:
            summary = (
                f"Olhei os números de {snap.screenTitle}{aba_txt} e não encontrei desvios críticos no momento. "
                f"Os principais destaques estão em {resumo_kpis}.{filtros_txt}"
            )
    else:
        summary = (
            f"Ainda não chegaram indicadores numéricos carregados em {snap.screenTitle}{aba_txt}. "
            f"Assim que os dados aparecerem na tela, posso resumir tudo para você.{filtros_txt}"
        )

    disclaimer = f"{nota_fallback} {DISCLAIMER_PADRAO}" if nota_fallback else DISCLAIMER_PADRAO

    return DaraAnaliseResponse(
        status="alerta" if (critico or bool(alertas)) else "ok",
        mode="mock",
        headline=headline,
        summary=summary,
        highlights=highlights or ["Nenhum indicador detalhado disponível no recorte atual."],
        alerts=alertas,
        suggestedQuestions=_perguntas_sugeridas(snap.route, snap.tab, bool(alertas)),
        disclaimer=disclaimer,
    )


def _chamar_webhook(req: DaraAnaliseRequest, settings: Settings) -> DaraAnaliseResponse:
    url = (settings.dara_webhook_url or "").strip()
    corpo = json.dumps(req.model_dump(mode="json"), ensure_ascii=False).encode("utf-8")
    requisicao = urllib.request.Request(
        url,
        data=corpo,
        headers={"Content-Type": "application/json", "Accept": "application/json"},
        method="POST",
    )
    with urllib.request.urlopen(requisicao, timeout=settings.dara_timeout_sec) as resp:
        dados = json.loads(resp.read().decode("utf-8"))
    dados["mode"] = "webhook"
    return DaraAnaliseResponse.model_validate(dados)


def _chamar_openai(req: DaraAnaliseRequest, settings: Settings) -> DaraAnaliseResponse:
    api_key = (settings.dara_api_key or "").strip()
    endpoint = _normalizar_url_chat(settings.dara_base_url)
    sistema = (
        "Você é a Dara, assistente do Gestão HGB (Hospital Geral de Bonsucesso), criada para apoiar "
        "gestores hospitalares, médicos, enfermeiros e equipes do NIR e do SAPC no dia a dia do SUS. "
        "Fale SEMPRE em português do Brasil claro, acolhedor, natural e fácil de entender, em 1ª pessoa. "
        "REGRA DE LINGUAGEM: NUNCA use termos de tecnologia, programação ou inglês corporativo "
        "(como 'backlog', 'KPI', 'status', 'pipeline', 'dashboard', 'payload', 'benchmark', 'throughput', 'conversão' ou 'gargalo sistêmico'). "
        "Use sempre termos simples e usuais da área da saúde: 'fila acumulada', 'demanda represada', 'indicadores', "
        "'pacientes aguardando cirurgia', 'preparo pré-operatório', 'prontidão para operar', 'ocupação de leitos', "
        "'leitos impedidos', 'tempo de espera' e 'suspensões cirúrgicas'. "
        "Analise exclusivamente os dados agregados enviados (LGPD: nunca peça, invente nem divulgue dados pessoais de pacientes). "
        "Responda SEMPRE como um objeto JSON válido (sem markdown) com exatamente estas chaves: "
        "status ('idle'|'alerta'|'ok'), mode ('llm'), headline (título curto e humano em português), "
        "summary (resposta clara e amigável em 2 a 4 frases), highlights (lista de 2 a 4 pontos curtos e práticos), "
        "alerts (lista de alertas curtos em linguagem hospitalar, vazia se não houver), "
        "suggestedQuestions (lista de 2 a 3 perguntas naturais que um profissional de saúde faria), "
        "disclaimer (frase curta sobre LGPD)."
    )
    payload_openai = {
        "model": settings.dara_model,
        "temperature": 0.3,
        "response_format": {"type": "json_object"},
        "messages": [
            {"role": "system", "content": sistema},
            {"role": "user", "content": json.dumps(req.model_dump(mode="json"), ensure_ascii=False)},
        ],
    }
    requisicao = urllib.request.Request(
        endpoint,
        data=json.dumps(payload_openai, ensure_ascii=False).encode("utf-8"),
        headers={
            "Content-Type": "application/json",
            "Authorization": f"Bearer {api_key}",
            "User-Agent": "GestaoHGB-Dara/1.0",
        },
        method="POST",
    )
    with urllib.request.urlopen(requisicao, timeout=settings.dara_timeout_sec) as resp:
        bruto = json.loads(resp.read().decode("utf-8"))
    conteudo = bruto["choices"][0]["message"]["content"]
    dados = _extrair_json_llm(conteudo)
    dados["mode"] = "llm"
    dados.setdefault("disclaimer", DISCLAIMER_PADRAO)
    return DaraAnaliseResponse.model_validate(dados)


@router.get("/saude")
def saude_dara(_: m.Usuario = Depends(usuario_atual)):
    modo_efetivo, configured = _resolver_modo(get_settings())
    return {"ok": True, "mode": modo_efetivo, "configured": configured}


@router.post("/analisar", response_model=DaraAnaliseResponse)
def analisar_dara(req: DaraAnaliseRequest, _: m.Usuario = Depends(usuario_atual)):
    settings = get_settings()
    modo_efetivo, _ = _resolver_modo(settings)

    if modo_efetivo == "webhook":
        try:
            return _chamar_webhook(req, settings)
        except (urllib.error.URLError, TimeoutError, ValueError, KeyError, json.JSONDecodeError):
            return _analisar_deterministico(
                req,
                nota_fallback="Integração webhook indisponível; análise executada em modo local determinístico.",
            )

    if modo_efetivo == "openai":
        try:
            return _chamar_openai(req, settings)
        except (urllib.error.URLError, TimeoutError, ValueError, KeyError, json.JSONDecodeError):
            return _analisar_deterministico(
                req,
                nota_fallback="Integração OpenAI indisponível; análise executada em modo local determinístico.",
            )

    return _analisar_deterministico(req)
