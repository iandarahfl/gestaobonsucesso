// Contexto semântico da Dara (assistente analítica do Gestão HGB).
// Contrato de dados com o backend, camada rigorosa de sanitização PII/LGPD
// e store reativo leve sem dependências externas.

import { useEffect, useRef, useSyncExternalStore } from "react";
import { api } from "./api";

// ---------------------------------------------------------------------------
// Tipos do contrato com o backend (/api/dara/analisar)
// ---------------------------------------------------------------------------

export type DaraKpiStatus = "ok" | "alerta" | "perigo" | "info" | "neutro";

export interface DaraKpiItem {
  label: string;
  value: string | number | null;
  unit?: string;
  variation?: string | number | null;
  status?: DaraKpiStatus;
}

export interface DaraTopItem {
  label: string;
  value: number;
}

export interface DaraSeriesMetric {
  name: string;
  min?: number | null;
  max?: number | null;
  avg?: number | null;
  last?: number | null;
  total?: number | null;
  topItems?: DaraTopItem[];
}

export type DaraChartType =
  | "linha"
  | "barras"
  | "rosca"
  | "matriz"
  | "faixas"
  | "tabela_agregada";

export interface DaraSeriesSummary {
  chartTitle: string;
  chartType: DaraChartType;
  pointsCount: number;
  xRange?: [string, string] | null;
  metrics: DaraSeriesMetric[];
  notes?: string;
}

export type DaraFilterValue = string | number | boolean | string[];

export interface DaraSnapshot {
  route: string;
  screenTitle: string;
  tab?: string;
  filters: Record<string, DaraFilterValue>;
  kpis: DaraKpiItem[];
  seriesSummary: DaraSeriesSummary[];
  updatedAt: string;
}

export type DaraActionMode =
  | "resumo"
  | "explicar_grafico"
  | "duvida"
  | "diagnostico";

export interface DaraRequest {
  question: string;
  mode?: DaraActionMode;
  snapshot: DaraSnapshot;
  focusedChart?: DaraSeriesSummary | null;
}

export interface DaraResponse {
  status: "idle" | "alerta" | "ok";
  mode: "mock" | "webhook" | "llm";
  headline: string;
  summary: string;
  highlights: string[];
  alerts: string[];
  suggestedQuestions: string[];
  disclaimer: string;
}

export interface DaraPromptRequest {
  question: string;
  mode: DaraActionMode;
  focusedChart?: DaraSeriesSummary | null;
  openDrawer?: boolean;
}

export interface DaraSeriesDef {
  key: string;
  name?: string;
  label?: string;
  includeTopItems?: boolean;
}

// ---------------------------------------------------------------------------
// Limites e regras de privacidade (LGPD / bloqueio de PII)
// ---------------------------------------------------------------------------

const MAX_KPIS = 30;
const MAX_SERIES_SUMMARY = 12;
const MAX_TOP_ITEMS = 10;
const MAX_STRING_LENGTH = 160;
const MAX_QUESTION_LENGTH = 500;
const MAX_FILTERS = 30;
const MAX_FILTER_ARRAY_ITEMS = 20;

const FORBIDDEN_KEYS: ReadonlySet<string> = new Set([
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
]);

const FORBIDDEN_KEY_TOKENS: readonly string[] = [
  "cpf",
  "cns",
  "senha",
  "token",
  "authorization",
  "prontuario",
  "telefone",
  "email",
  "endereco",
  "observacao",
  "observacoes",
  "reserva_paciente",
  "medico_solicitante",
];

// Ordem de mascaramento: JWT -> E-mail -> CNS (15 dígitos) -> CPF (11 dígitos) -> Telefone BR
const JWT_REGEX = /\beyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\b/g;
const EMAIL_REGEX = /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g;
const CNS_REGEX = /\b[12789]\d{14}\b/g;
const CNS_SPACED_REGEX = /\b[12789]\d{2}\s\d{4}\s\d{4}\s\d{4}\b/g;
const CPF_REGEX = /\b\d{3}\.?\d{3}\.?\d{3}-?\d{2}\b/g;
const PHONE_BR_REGEX =
  /(?:\+?55\s?)?(?:\(\d{2}\)\s?|\b\d{2}\s)(?:9\d{4}|\d{4})[-\s]?\d{4}\b/g;

function normalizeKey(key: string): string {
  return key
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .trim()
    .toLowerCase();
}

function isForbiddenKey(key: string): boolean {
  const norm = normalizeKey(key);
  if (!norm) return true;
  if (FORBIDDEN_KEYS.has(norm)) return true;
  const parts = norm.split(/[\s\-_.]+/);
  for (const token of FORBIDDEN_KEY_TOKENS) {
    if (norm === token || parts.includes(token)) return true;
  }
  return false;
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

function toFiniteNumber(value: unknown): number | null {
  if (typeof value === "number") {
    return Number.isFinite(value) ? value : null;
  }
  if (typeof value === "string") {
    const trimmed = value.trim();
    if (!trimmed) return null;
    const parsed = Number(trimmed);
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}

/**
 * Mascara padrões sensíveis (JWT, e-mail, CNS, CPF e telefones brasileiros)
 * e limita o comprimento do texto.
 */
export function sanitizeText(
  text: string,
  maxLength: number = MAX_STRING_LENGTH,
): string {
  if (typeof text !== "string") return "";
  let cleaned = text
    .replace(JWT_REGEX, "[TOKEN_OCULTO]")
    .replace(EMAIL_REGEX, "[EMAIL_OCULTO]")
    .replace(CNS_REGEX, "[CNS_OCULTO]")
    .replace(CNS_SPACED_REGEX, "[CNS_OCULTO]")
    .replace(CPF_REGEX, "[CPF_OCULTO]")
    .replace(PHONE_BR_REGEX, "[TEL_OCULTO]")
    .replace(/\s+/g, " ")
    .trim();

  if (maxLength > 0 && cleaned.length > maxLength) {
    cleaned = `${cleaned.slice(0, Math.max(0, maxLength - 1)).trimEnd()}…`;
  }
  return cleaned;
}

/**
 * Verifica se um valor (string, array ou objeto) contém padrões de PII
 * ou chaves proibidas pela política de privacidade.
 */
export function containsPii(input: unknown, _depth = 0): boolean {
  if (input === null || input === undefined || _depth > 8) return false;

  if (typeof input === "string") {
    JWT_REGEX.lastIndex = 0;
    EMAIL_REGEX.lastIndex = 0;
    CNS_REGEX.lastIndex = 0;
    CNS_SPACED_REGEX.lastIndex = 0;
    CPF_REGEX.lastIndex = 0;
    PHONE_BR_REGEX.lastIndex = 0;
    return (
      JWT_REGEX.test(input) ||
      EMAIL_REGEX.test(input) ||
      CNS_REGEX.test(input) ||
      CNS_SPACED_REGEX.test(input) ||
      CPF_REGEX.test(input) ||
      PHONE_BR_REGEX.test(input)
    );
  }

  if (Array.isArray(input)) {
    return input.some((item) => containsPii(item, _depth + 1));
  }

  if (typeof input === "object") {
    for (const [key, value] of Object.entries(input as Record<string, unknown>)) {
      if (isForbiddenKey(key)) return true;
      if (containsPii(value, _depth + 1)) return true;
    }
  }

  return false;
}

/**
 * Remove chaves proibidas e sanitiza valores de filtros antes de armazenar ou enviar.
 */
export function sanitizeFilters(
  filters: Record<string, unknown> | null | undefined,
): Record<string, DaraFilterValue> {
  const result: Record<string, DaraFilterValue> = {};
  if (!filters || typeof filters !== "object") return result;

  let count = 0;
  for (const [rawKey, rawValue] of Object.entries(filters)) {
    if (count >= MAX_FILTERS) break;
    if (isForbiddenKey(rawKey)) continue;
    if (rawValue === undefined || rawValue === null) continue;

    const key = sanitizeText(rawKey, 64);
    if (!key) continue;

    if (typeof rawValue === "boolean") {
      result[key] = rawValue;
      count++;
    } else if (typeof rawValue === "number") {
      if (Number.isFinite(rawValue)) {
        result[key] = rawValue;
        count++;
      }
    } else if (typeof rawValue === "string") {
      const cleanVal = sanitizeText(rawValue, MAX_STRING_LENGTH);
      if (cleanVal) {
        result[key] = cleanVal;
        count++;
      }
    } else if (Array.isArray(rawValue)) {
      const cleanArr = rawValue
        .filter((item): item is string | number => typeof item === "string" || typeof item === "number")
        .map((item) => sanitizeText(String(item), MAX_STRING_LENGTH))
        .filter((item) => item.length > 0)
        .slice(0, MAX_FILTER_ARRAY_ITEMS);
      if (cleanArr.length > 0) {
        result[key] = cleanArr;
        count++;
      }
    }
  }

  return result;
}

function sanitizeKpiItem(kpi: DaraKpiItem): DaraKpiItem | null {
  if (!kpi || typeof kpi !== "object") return null;
  const label = sanitizeText(kpi.label, MAX_STRING_LENGTH);
  if (!label) return null;

  let value: string | number | null = null;
  if (typeof kpi.value === "number") {
    value = Number.isFinite(kpi.value) ? kpi.value : null;
  } else if (typeof kpi.value === "string") {
    value = sanitizeText(kpi.value, MAX_STRING_LENGTH);
  }

  const sanitized: DaraKpiItem = { label, value };

  if (typeof kpi.unit === "string") {
    const unit = sanitizeText(kpi.unit, 32);
    if (unit) sanitized.unit = unit;
  }

  if (kpi.variation !== undefined) {
    if (typeof kpi.variation === "number") {
      sanitized.variation = Number.isFinite(kpi.variation) ? kpi.variation : null;
    } else if (typeof kpi.variation === "string") {
      sanitized.variation = sanitizeText(kpi.variation, 64);
    } else {
      sanitized.variation = null;
    }
  }

  if (kpi.status) {
    sanitized.status = kpi.status;
  }

  return sanitized;
}

function sanitizeSeriesMetric(metric: DaraSeriesMetric): DaraSeriesMetric | null {
  if (!metric || typeof metric !== "object") return null;
  const name = sanitizeText(metric.name, MAX_STRING_LENGTH);
  if (!name) return null;

  const clean: DaraSeriesMetric = { name };

  if (metric.min !== undefined) clean.min = toFiniteNumber(metric.min);
  if (metric.max !== undefined) clean.max = toFiniteNumber(metric.max);
  if (metric.avg !== undefined) clean.avg = toFiniteNumber(metric.avg);
  if (metric.last !== undefined) clean.last = toFiniteNumber(metric.last);
  if (metric.total !== undefined) clean.total = toFiniteNumber(metric.total);

  if (Array.isArray(metric.topItems)) {
    const topItems: DaraTopItem[] = [];
    for (const item of metric.topItems) {
      if (topItems.length >= MAX_TOP_ITEMS) break;
      if (!item || typeof item !== "object") continue;
      const label = sanitizeText(item.label, MAX_STRING_LENGTH);
      const val = toFiniteNumber(item.value);
      if (label && val !== null) {
        topItems.push({ label, value: round2(val) });
      }
    }
    if (topItems.length > 0) {
      clean.topItems = topItems;
    }
  }

  return clean;
}

export function sanitizeSeriesSummary(
  series: DaraSeriesSummary,
): DaraSeriesSummary {
  const chartTitle = sanitizeText(series.chartTitle, MAX_STRING_LENGTH) || "Gráfico";
  const pointsCount =
    typeof series.pointsCount === "number" && Number.isFinite(series.pointsCount)
      ? Math.max(0, Math.floor(series.pointsCount))
      : 0;

  let xRange: [string, string] | null | undefined = series.xRange;
  if (Array.isArray(series.xRange) && series.xRange.length === 2) {
    const start = sanitizeText(String(series.xRange[0] ?? ""), MAX_STRING_LENGTH);
    const end = sanitizeText(String(series.xRange[1] ?? ""), MAX_STRING_LENGTH);
    xRange = start || end ? [start, end] : null;
  } else if (series.xRange !== undefined) {
    xRange = null;
  }

  const metrics: DaraSeriesMetric[] = [];
  if (Array.isArray(series.metrics)) {
    for (const m of series.metrics) {
      const cleanMetric = sanitizeSeriesMetric(m);
      if (cleanMetric) metrics.push(cleanMetric);
    }
  }

  const clean: DaraSeriesSummary = {
    chartTitle,
    chartType: series.chartType,
    pointsCount,
    metrics,
  };

  if (xRange !== undefined) {
    clean.xRange = xRange;
  }

  if (typeof series.notes === "string") {
    const notes = sanitizeText(series.notes, MAX_STRING_LENGTH);
    if (notes) clean.notes = notes;
  }

  return clean;
}

/**
 * Sanitiza um DaraSnapshot completo removendo PII, chaves proibidas
 * e aplicando limites máximos de tamanho.
 */
export function sanitizeSnapshot(snapshot: DaraSnapshot): DaraSnapshot {
  const route = sanitizeText(snapshot.route || "/", MAX_STRING_LENGTH) || "/";
  const screenTitle =
    sanitizeText(snapshot.screenTitle || "Painel", MAX_STRING_LENGTH) || "Painel";
  const tab =
    typeof snapshot.tab === "string"
      ? sanitizeText(snapshot.tab, MAX_STRING_LENGTH) || undefined
      : undefined;

  const filters = sanitizeFilters(snapshot.filters);

  const kpis: DaraKpiItem[] = [];
  if (Array.isArray(snapshot.kpis)) {
    for (const item of snapshot.kpis) {
      if (kpis.length >= MAX_KPIS) break;
      const cleanKpi = sanitizeKpiItem(item);
      if (cleanKpi) kpis.push(cleanKpi);
    }
  }

  const seriesSummary: DaraSeriesSummary[] = [];
  if (Array.isArray(snapshot.seriesSummary)) {
    for (const series of snapshot.seriesSummary) {
      if (seriesSummary.length >= MAX_SERIES_SUMMARY) break;
      if (!series || typeof series !== "object") continue;
      seriesSummary.push(sanitizeSeriesSummary(series));
    }
  }

  const updatedAt =
    typeof snapshot.updatedAt === "string" && snapshot.updatedAt.trim()
      ? sanitizeText(snapshot.updatedAt, 64)
      : new Date().toISOString();

  const clean: DaraSnapshot = {
    route,
    screenTitle,
    filters,
    kpis,
    seriesSummary,
    updatedAt,
  };

  if (tab) clean.tab = tab;

  return clean;
}

/**
 * Agrega dados de gráficos (ex.: Recharts) em um DaraSeriesSummary
 * 100% numérico/estatístico, sem expor linhas brutas ou dados pessoais.
 */
export function summarizeChartSeries<T extends Record<string, unknown>>(
  chartTitle: string,
  chartType: DaraChartType,
  dados: readonly T[] | null | undefined,
  xKey: string,
  seriesDefs: readonly (string | DaraSeriesDef)[],
  notes?: string,
): DaraSeriesSummary {
  const rows = Array.isArray(dados) ? dados : [];
  const pointsCount = rows.length;

  let xRange: [string, string] | null = null;
  if (pointsCount > 0 && xKey && !isForbiddenKey(xKey)) {
    const firstRaw = rows[0]?.[xKey];
    const lastRaw = rows[pointsCount - 1]?.[xKey];
    const firstX = firstRaw !== undefined && firstRaw !== null ? sanitizeText(String(firstRaw), MAX_STRING_LENGTH) : "";
    const lastX = lastRaw !== undefined && lastRaw !== null ? sanitizeText(String(lastRaw), MAX_STRING_LENGTH) : "";
    if (firstX || lastX) {
      xRange = [firstX, lastX];
    }
  }

  const defaultTopItems =
    chartType === "barras" ||
    chartType === "rosca" ||
    chartType === "faixas" ||
    chartType === "matriz" ||
    chartType === "tabela_agregada";

  const metrics: DaraSeriesMetric[] = [];

  for (const rawDef of seriesDefs) {
    const def: DaraSeriesDef =
      typeof rawDef === "string" ? { key: rawDef, name: rawDef } : rawDef;

    if (!def.key || isForbiddenKey(def.key)) continue;

    const metricName = sanitizeText(def.name ?? def.label ?? def.key, MAX_STRING_LENGTH);
    if (!metricName) continue;

    const values: number[] = [];
    const labeledValues: DaraTopItem[] = [];

    for (const row of rows) {
      const num = toFiniteNumber(row?.[def.key]);
      if (num === null) continue;
      values.push(num);

      if (xKey && !isForbiddenKey(xKey)) {
        const rawLabel = row?.[xKey];
        if (rawLabel !== undefined && rawLabel !== null) {
          const cleanLabel = sanitizeText(String(rawLabel), MAX_STRING_LENGTH);
          if (cleanLabel) {
            labeledValues.push({ label: cleanLabel, value: round2(num) });
          }
        }
      }
    }

    if (values.length === 0) {
      metrics.push({
        name: metricName,
        min: null,
        max: null,
        avg: null,
        last: null,
        total: null,
      });
      continue;
    }

    let min = values[0];
    let max = values[0];
    let sum = 0;
    for (const v of values) {
      if (v < min) min = v;
      if (v > max) max = v;
      sum += v;
    }

    const metric: DaraSeriesMetric = {
      name: metricName,
      min: round2(min),
      max: round2(max),
      avg: round2(sum / values.length),
      last: round2(values[values.length - 1]),
      total: round2(sum),
    };

    const shouldIncludeTop = def.includeTopItems ?? defaultTopItems;
    if (shouldIncludeTop && labeledValues.length > 0) {
      metric.topItems = [...labeledValues]
        .sort((a, b) => b.value - a.value)
        .slice(0, MAX_TOP_ITEMS);
    }

    metrics.push(metric);
  }

  return sanitizeSeriesSummary({
    chartTitle,
    chartType,
    pointsCount,
    xRange,
    metrics,
    notes,
  });
}

/** Alias conveniente para `summarizeChartSeries`. */
export const summarizeSeries = summarizeChartSeries;

// ---------------------------------------------------------------------------
// Store leve reativo (useSyncExternalStore + pub/sub de ações)
// ---------------------------------------------------------------------------

const snapshotsByRoute = new Map<string, DaraSnapshot>();
let activeSnapshot: DaraSnapshot | null = null;

const snapshotListeners = new Set<() => void>();
const actionListeners = new Set<(req: DaraPromptRequest) => void>();

function notifySnapshotListeners(): void {
  for (const listener of snapshotListeners) {
    listener();
  }
}

function subscribeSnapshot(listener: () => void): () => void {
  snapshotListeners.add(listener);
  return () => {
    snapshotListeners.delete(listener);
  };
}

function stableSnapshotFingerprint(snapshot: DaraSnapshot): string {
  // Ignora updatedAt para evitar loops infinitos quando a página gera timestamp no render.
  return JSON.stringify({
    route: snapshot.route,
    screenTitle: snapshot.screenTitle,
    tab: snapshot.tab ?? null,
    filters: snapshot.filters,
    kpis: snapshot.kpis,
    seriesSummary: snapshot.seriesSummary,
  });
}

/**
 * Sanitiza e registra o snapshot atual por rota e como snapshot ativo.
 */
export function registerDaraSnapshot(snapshot: DaraSnapshot): void {
  const clean = sanitizeSnapshot(snapshot);
  const prev = activeSnapshot;

  if (
    prev &&
    prev.route === clean.route &&
    stableSnapshotFingerprint(prev) === stableSnapshotFingerprint(clean)
  ) {
    snapshotsByRoute.set(clean.route, prev);
    return;
  }

  snapshotsByRoute.set(clean.route, clean);
  activeSnapshot = clean;
  notifySnapshotListeners();
}

/**
 * Adiciona ou atualiza um gráfico (sanitizado) no snapshot ativo.
 */
export function updateDaraChart(chart: DaraSeriesSummary): void {
  const cleanChart = sanitizeSeriesSummary(chart);

  if (!activeSnapshot) {
    const fallbackRoute =
      typeof window !== "undefined" ? window.location.pathname : "/";
    const initial = sanitizeSnapshot({
      route: fallbackRoute,
      screenTitle: "Painel",
      filters: {},
      kpis: [],
      seriesSummary: [cleanChart],
      updatedAt: new Date().toISOString(),
    });
    snapshotsByRoute.set(initial.route, initial);
    activeSnapshot = initial;
    notifySnapshotListeners();
    return;
  }

  const existing = activeSnapshot.seriesSummary;
  const idx = existing.findIndex(
    (s) => s.chartTitle.toLowerCase() === cleanChart.chartTitle.toLowerCase(),
  );

  let nextSeries: DaraSeriesSummary[];
  if (idx >= 0) {
    if (JSON.stringify(existing[idx]) === JSON.stringify(cleanChart)) {
      return;
    }
    nextSeries = existing.map((item, i) => (i === idx ? cleanChart : item));
  } else {
    nextSeries = [...existing, cleanChart].slice(0, MAX_SERIES_SUMMARY);
  }

  const updated: DaraSnapshot = {
    ...activeSnapshot,
    seriesSummary: nextSeries,
    updatedAt: new Date().toISOString(),
  };

  snapshotsByRoute.set(updated.route, updated);
  activeSnapshot = updated;
  notifySnapshotListeners();
}

/**
 * Retorna o snapshot ativo mais recente (ou null se nenhum foi registrado).
 */
export function getActiveDaraSnapshot(): DaraSnapshot | null {
  return activeSnapshot;
}

/**
 * Retorna o snapshot armazenado para uma rota específica, se existir.
 */
export function getDaraSnapshotByRoute(route: string): DaraSnapshot | null {
  return snapshotsByRoute.get(sanitizeText(route, MAX_STRING_LENGTH)) ?? null;
}

/**
 * Hook reativo para o componente DaraAgent acompanhar mudanças de tela/aba/KPIs.
 */
export function useDaraSnapshot(): DaraSnapshot | null {
  return useSyncExternalStore(
    subscribeSnapshot,
    getActiveDaraSnapshot,
    getActiveDaraSnapshot,
  );
}

/**
 * Hook conveniente para páginas registrarem seu snapshot semântico
 * sempre que filtros, aba ou métricas mudarem (com proteção contra loops).
 */
export function useRegisterDaraSnapshot(snapshot: DaraSnapshot | null): void {
  const lastFingerprintRef = useRef<string | null>(null);
  const cleanSnapshot = snapshot ? sanitizeSnapshot(snapshot) : null;
  const fingerprint = cleanSnapshot
    ? stableSnapshotFingerprint(cleanSnapshot)
    : null;

  useEffect(() => {
    if (!cleanSnapshot || !fingerprint) return;
    if (lastFingerprintRef.current === fingerprint) return;
    lastFingerprintRef.current = fingerprint;
    registerDaraSnapshot(cleanSnapshot);
  }, [fingerprint, cleanSnapshot]);
}

/**
 * Dispara uma ação para o DaraAgent (ex.: abrir drawer e explicar um gráfico).
 */
export function requestDaraAction(req: DaraPromptRequest): void {
  const cleanReq: DaraPromptRequest = {
    question: sanitizeText(req.question, MAX_QUESTION_LENGTH),
    mode: req.mode,
    focusedChart: req.focusedChart
      ? sanitizeSeriesSummary(req.focusedChart)
      : req.focusedChart ?? null,
    openDrawer: req.openDrawer ?? true,
  };

  for (const listener of actionListeners) {
    listener(cleanReq);
  }
}

/**
 * Inscreve um listener para solicitações de ação direcionadas à Dara.
 */
export function subscribeDaraActions(
  listener: (req: DaraPromptRequest) => void,
): () => void {
  actionListeners.add(listener);
  return () => {
    actionListeners.delete(listener);
  };
}

// ---------------------------------------------------------------------------
// Cliente HTTP da Dara (/api/dara/analisar)
// ---------------------------------------------------------------------------

/**
 * Envia pergunta e snapshot rigorosamente sanitizados ao endpoint da Dara.
 */
export async function askDara(req: DaraRequest): Promise<DaraResponse> {
  const payload: DaraRequest = {
    question: sanitizeText(req.question, MAX_QUESTION_LENGTH),
    mode: req.mode,
    snapshot: sanitizeSnapshot(req.snapshot),
    focusedChart: req.focusedChart
      ? sanitizeSeriesSummary(req.focusedChart)
      : null,
  };

  return api<DaraResponse>("/dara/analisar", {
    method: "POST",
    body: JSON.stringify(payload),
  });
}
