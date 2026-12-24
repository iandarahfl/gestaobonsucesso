import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type FormEvent,
} from "react";
import { useLocation } from "react-router-dom";
import { useAuth } from "../auth";
import {
  askDara,
  subscribeDaraActions,
  useDaraSnapshot,
  type DaraActionMode,
  type DaraResponse,
  type DaraSeriesSummary,
  type DaraSnapshot,
} from "../daraContext";

type AvatarMood = "idle" | "analisando" | "alerta";
type DaraVideoState = "idle" | "wave" | "thinking" | "alert";

interface DaraMessage {
  id: string;
  role: "user" | "assistant";
  text?: string;
  mode?: DaraActionMode;
  chartTitle?: string;
  response?: DaraResponse;
  error?: string;
  retryPayload?: {
    question: string;
    mode: DaraActionMode;
    focusedChart: DaraSeriesSummary | null;
  };
  timestamp: string;
}

interface CloudTip {
  text: string;
  actionLabel?: string;
  mode?: DaraActionMode;
  question?: string;
  tone?: "padrao" | "alerta";
  pose?: DaraVideoState;
}

const VIDEO_SRC: Record<DaraVideoState, string> = {
  idle: "/marca/dara-idle.webm",
  wave: "/marca/dara-wave.webm",
  thinking: "/marca/dara-thinking.webm",
  alert: "/marca/dara-alert.webm",
};

const POSTER_SRC: Record<DaraVideoState, string> = {
  idle: "/marca/dara-idle.webp",
  wave: "/marca/dara-wave.webp",
  thinking: "/marca/dara-thinking.webp",
  alert: "/marca/dara-alert.webp",
};

const ALL_STATES: DaraVideoState[] = ["idle", "wave", "thinking", "alert"];

const CLOUD_ROTATE_MS = 14000;
const CLOUD_INITIAL_DELAY_MS = 1600;

const MOOD_LABEL: Record<AvatarMood, string> = {
  idle: "Pronta",
  analisando: "Analisando…",
  alerta: "Atenção",
};

const QUICK_ACTIONS: Array<{
  label: string;
  mode: DaraActionMode;
  question: string;
}> = [
  {
    label: "Resumo executivo",
    mode: "resumo",
    question: "Dara, me faz um resumo rápido dos indicadores desta tela?",
  },
  {
    label: "Pontos de atenção",
    mode: "diagnostico",
    question: "Tem algum ponto de atenção ou alerta que eu precise priorizar aqui?",
  },
  {
    label: "Como usar esta tela",
    mode: "duvida",
    question: "Como eu interpreto e uso melhor esta tela do sistema?",
  },
];

function inferModeFromQuestion(text: string): DaraActionMode {
  const q = text.toLowerCase();
  if (/(gr[áa]fico|tend[êe]ncia|evolu[çc][ãa]o|s[ée]rie|censo nos [úu]ltimos)/.test(q)) {
    return "explicar_grafico";
  }
  if (/(alerta|aten[çc][ãa]o|prioriz|cr[íi]tic|gargalo|desvio|a[çc][ãa]o imediata|impedido)/.test(q)) {
    return "diagnostico";
  }
  if (/(como funciona|como usar|como interpretar|como importar|como atualizar|o que [ée]|smsrio|e-sus|bmh|lgpd|privacidade|filtro)/.test(q)) {
    return "duvida";
  }
  return "resumo";
}

const GENERAL_TIPS: CloudTip[] = [
  {
    text: "Oi! Sou a Dara. Clique em mim para resumir os indicadores desta tela!",
    actionLabel: "Ver resumo",
    mode: "resumo",
    question: "Faça um resumo executivo dos indicadores desta tela.",
    pose: "wave",
  },
  {
    text: "Viu um gráfico interessante? Clique em \"Explicar gráfico\" que eu traduzo para você!",
    actionLabel: "Explicar painel",
    mode: "explicar_grafico",
    question: "Explique o gráfico principal desta tela para mim.",
    pose: "alert",
  },
  {
    text: "Estou acompanhando os gráficos no tablet — quer um panorama para a direção?",
    actionLabel: "Resumo executivo",
    mode: "resumo",
    question: "Faça um resumo executivo para a direção com os números desta tela.",
    pose: "thinking",
  },
  {
    text: "Fique tranquilo: só analiso indicadores agregados, seguindo a LGPD.",
    actionLabel: "Tirar dúvida",
    mode: "duvida",
    question: "Como funciona a privacidade e a LGPD no Gestão HGB?",
    pose: "idle",
  },
];

const ROUTE_TIPS: Record<string, CloudTip[]> = {
  "/": [
    {
      text: "Olá! Quer um resumo executivo do panorama geral do hospital hoje?",
      actionLabel: "Resumir panorama",
      mode: "resumo",
      question: "Faça um resumo executivo do panorama geral do hospital.",
      pose: "wave",
    },
    {
      text: "Posso verificar se algum relatório do SMSRio ou e-SUS precisa de atualização!",
      actionLabel: "Checar atenção",
      mode: "diagnostico",
      question: "Quais são os principais pontos de atenção no panorama e nas importações?",
      pose: "thinking",
    },
  ],
  "/fila": [
    {
      text: "Quer saber quais especialidades concentram a maior fila cirúrgica?",
      actionLabel: "Analisar fila",
      mode: "resumo",
      question: "Resuma a situação da Fila Cirúrgica e destaque os principais gargalos.",
      pose: "thinking",
    },
    {
      text: "Posso explicar o fluxo de entradas e saídas da fila em segundos!",
      actionLabel: "Diagnóstico",
      mode: "diagnostico",
      question: "Quais são os alertas prioritários da Fila Cirúrgica atual?",
      pose: "alert",
    },
  ],
  "/leitos": [
    {
      text: "Quer um resumo rápido da ocupação, giro e leitos impedidos?",
      actionLabel: "Resumir leitos",
      mode: "resumo",
      question: "Resuma os indicadores atuais da Gestão de Leitos.",
      pose: "thinking",
    },
    {
      text: "Alguma dúvida sobre a fórmula do BMH ou paciente-dia? É só perguntar!",
      actionLabel: "Explicar BMH",
      mode: "duvida",
      question: "Como funciona o cálculo do quadro BMH e da taxa de ocupação?",
      pose: "alert",
    },
  ],
  "/centro-cirurgico": [
    {
      text: "Quer ver os principais motivos de suspensão e o desempenho das salas?",
      actionLabel: "Analisar centro",
      mode: "diagnostico",
      question: "Aponte os principais pontos de atenção do Centro Cirúrgico.",
      pose: "alert",
    },
    {
      text: "Posso gerar um resumo executivo das cirurgias realizadas e suspensas!",
      actionLabel: "Resumo executivo",
      mode: "resumo",
      question: "Faça um resumo executivo do Centro Cirúrgico no período selecionado.",
      pose: "thinking",
    },
  ],
  "/sapc": [
    {
      text: "Quer um diagnóstico rápido dos pacientes prontos e exames vencendo no SAPC?",
      actionLabel: "Diagnóstico SAPC",
      mode: "diagnostico",
      question: "Faça um diagnóstico da prontidão e dos itens vencidos ou vencendo no SAPC.",
      pose: "thinking",
    },
  ],
  "/importacoes": [
    {
      text: "Dúvida sobre qual período exportar no SMSRio ou no e-SUS Report?",
      actionLabel: "Tirar dúvida",
      mode: "duvida",
      question: "Qual é a rotina diária de importação de relatórios do SMSRio e e-SUS?",
      pose: "alert",
    },
  ],
};

function buildTipsForSnapshot(snapshot: DaraSnapshot): CloudTip[] {
  const tips: CloudTip[] = [];

  const alertKpi = snapshot.kpis.find(
    (k) =>
      (k.status === "perigo" || k.status === "alerta") &&
      k.value !== null &&
      k.value !== "",
  );
  if (alertKpi) {
    const val = `${alertKpi.value}${alertKpi.unit ? ` ${alertKpi.unit}` : ""}`;
    tips.push({
      text: `Atenção! Notei ${alertKpi.label} em ${val}. Quer que eu analise?`,
      actionLabel: "Analisar alerta",
      mode: "diagnostico",
      question: `Analise o alerta em ${alertKpi.label} (${val}) e os demais indicadores desta tela.`,
      tone: "alerta",
      pose: "alert",
    });
  }

  const routeSpecific = ROUTE_TIPS[snapshot.route] ?? [];
  tips.push(...routeSpecific, ...GENERAL_TIPS);
  return tips;
}

function createId(): string {
  return `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

/**
 * Pilha de vídeos WebM com canal alpha transparente (VP9 yuva420p), crossfade
 * suave entre cenas (mantendo o vídeo anterior vivo durante a transição) e
 * fallback instantâneo para WebP estático.
 */
function DaraVideoStack({
  state,
  className = "",
  style,
}: {
  state: DaraVideoState;
  className?: string;
  style?: CSSProperties;
}) {
  const videoRefs = useRef<Partial<Record<DaraVideoState, HTMLVideoElement | null>>>({});
  const pauseTimersRef = useRef<Partial<Record<DaraVideoState, number>>>({});
  const prevStateRef = useRef<DaraVideoState>(state);
  const [prevState, setPrevState] = useState<DaraVideoState | null>(null);
  const [readyMap, setReadyMap] = useState<Partial<Record<DaraVideoState, boolean>>>({});
  const [failedMap, setFailedMap] = useState<Partial<Record<DaraVideoState, boolean>>>({});

  useEffect(() => {
    const previous = prevStateRef.current;
    if (previous !== state) {
      setPrevState(previous);
      prevStateRef.current = state;
    }

    const clearPrevTimer = window.setTimeout(() => {
      setPrevState(null);
    }, 520);

    for (const s of ALL_STATES) {
      const el = videoRefs.current[s];
      if (!el) continue;
      window.clearTimeout(pauseTimersRef.current[s]);

      if (s === state) {
        if (s !== "idle") {
          try {
            el.currentTime = 0;
          } catch {
            /* stream ainda carregando */
          }
        }
        el.play().catch(() => {
          /* autoplay pode aguardar interação */
        });
      } else {
        // Mantém o vídeo anterior reproduzindo durante o crossfade para evitar corte seco.
        pauseTimersRef.current[s] = window.setTimeout(() => {
          el.pause();
        }, 520);
      }
    }

    return () => {
      window.clearTimeout(clearPrevTimer);
    };
  }, [state]);

  useEffect(() => {
    const timers = pauseTimersRef.current;
    return () => {
      for (const s of ALL_STATES) {
        window.clearTimeout(timers[s]);
      }
    };
  }, []);

  const activeVideoReady = Boolean(readyMap[state] && !failedMap[state]);

  return (
    <span className={`dara-sprite-stack ${className}`} style={style}>
      <img
        src={POSTER_SRC[state]}
        alt="Dara · Assistente HGB"
        className={`dara-sprite-layer ${activeVideoReady ? "" : "ativa"}`}
        draggable={false}
      />
      {ALL_STATES.map((s) =>
        failedMap[s] ? null : (
          <video
            key={s}
            ref={(node) => {
              videoRefs.current[s] = node;
            }}
            src={VIDEO_SRC[s]}
            muted
            loop
            playsInline
            autoPlay={s === state}
            preload="auto"
            aria-hidden={s !== state}
            onCanPlay={() =>
              setReadyMap((prev) => (prev[s] ? prev : { ...prev, [s]: true }))
            }
            onError={() =>
              setFailedMap((prev) => (prev[s] ? prev : { ...prev, [s]: true }))
            }
            className={`dara-sprite-layer dara-video-layer ${
              s === state && readyMap[s]
                ? "ativa"
                : s === prevState && readyMap[s]
                  ? "saindo"
                  : ""
            }`}
          />
        ),
      )}
    </span>
  );
}

/**
 * Renderiza a resposta da Dara com efeito natural de digitação progressiva
 * e revelação suave dos destaques, alertas e sugestões.
 */
function TypedDaraReply({
  response,
  animate,
  disabled,
  onProgress,
  onSelectSuggestion,
}: {
  response: DaraResponse;
  animate: boolean;
  disabled: boolean;
  onProgress: () => void;
  onSelectSuggestion: (sug: string) => void;
}) {
  const words = useMemo(() => response.summary.split(/\s+/).filter(Boolean), [response.summary]);
  const [visibleWords, setVisibleWords] = useState<number>(animate ? 0 : words.length);
  const done = visibleWords >= words.length;

  useEffect(() => {
    if (!animate) {
      setVisibleWords(words.length);
      return;
    }
    setVisibleWords(0);
    let idx = 0;
    const timer = window.setInterval(() => {
      idx += 2;
      if (idx >= words.length) {
        setVisibleWords(words.length);
        window.clearInterval(timer);
      } else {
        setVisibleWords(idx);
      }
      onProgress();
    }, 34);
    return () => window.clearInterval(timer);
  }, [animate, words, onProgress]);

  const displayedSummary = done ? response.summary : words.slice(0, visibleWords).join(" ");

  return (
    <div className="dara-resposta">
      <div className="dara-resposta-topo">
        <h3>{response.headline}</h3>
        {response.status === "alerta" && (
          <span className="chip chip-alerta">Atenção</span>
        )}
      </div>

      <p className="dara-resposta-resumo">
        {displayedSummary}
        {!done && <span className="dara-cursor" aria-hidden="true" />}
      </p>

      {done && (
        <div className="dara-revelar">
          {response.highlights.length > 0 && (
            <ul className="dara-highlights">
              {response.highlights.map((item, idx) => (
                <li key={idx}>{item}</li>
              ))}
            </ul>
          )}

          {response.alerts.length > 0 && (
            <div className="dara-alertas">
              <strong>Pontos de atenção</strong>
              <ul>
                {response.alerts.map((alerta, idx) => (
                  <li key={idx}>{alerta}</li>
                ))}
              </ul>
            </div>
          )}

          {response.suggestedQuestions.length > 0 && (
            <div className="dara-sugestoes">
              {response.suggestedQuestions.map((sug, idx) => (
                <button
                  key={idx}
                  type="button"
                  className="dara-sugestao-chip"
                  disabled={disabled}
                  onClick={() => onSelectSuggestion(sug)}
                >
                  {sug}
                </button>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

function DaraPortraitStage({ mood }: { mood: AvatarMood }) {
  const [hover, setHover] = useState(false);

  const state: DaraVideoState =
    mood === "analisando"
      ? "thinking"
      : mood === "alerta"
        ? "alert"
        : hover
          ? "wave"
          : "idle";

  return (
    <div
      className={`dara-avatar-palco mood-${mood}`}
      aria-label={`Avatar da Dara (${MOOD_LABEL[mood]})`}
      onMouseEnter={() => setHover(true)}
      onMouseLeave={() => setHover(false)}
    >
      <div className={`dara-ideia-nuvens mood-${mood}`} aria-hidden="true">
        <svg viewBox="0 0 64 34" className="dara-ideia-svg">
          <circle cx="14" cy="30" r="2.4" className="dara-ideia-bolha b1" />
          <circle cx="21" cy="24.5" r="3.4" className="dara-ideia-bolha b2" />
          <path
            d="M27 21.5h22.5a6.5 6.5 0 0 0 .8-12.95A8.8 8.8 0 0 0 33.4 6.2a7 7 0 0 0-9.6 6.45A5.4 5.4 0 0 0 27 21.5Z"
            className="dara-ideia-nuvem-forma"
          />
          <circle cx="33.5" cy="14" r="1.8" className="dara-ideia-ponto p1" />
          <circle cx="39.5" cy="14" r="1.8" className="dara-ideia-ponto p2" />
          <circle cx="45.5" cy="14" r="1.8" className="dara-ideia-ponto p3" />
        </svg>
      </div>
      <DaraVideoStack state={state} className="dara-portrait-stack" />
    </div>
  );
}

function getUserInitials(name?: string | null): string {
  const parts = (name ?? "").trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return "EU";
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
}

export default function DaraAgent() {
  const { usuario } = useAuth();
  const userInitials = useMemo(() => getUserInitials(usuario?.nome), [usuario?.nome]);
  const userLabel = useMemo(() => usuario?.nome?.split(/\s+/)[0] || "Você", [usuario?.nome]);
  const location = useLocation();
  const snapshot = useDaraSnapshot();

  const [aberto, setAberto] = useState(false);
  const [minimizada, setMinimizada] = useState(false);
  const [nuvemSilenciada, setNuvemSilenciada] = useState(false);
  const [nuvemVisivel, setNuvemVisivel] = useState(false);
  const [tipIndex, setTipIndex] = useState(0);

  // Estados de animação expressiva da Dara
  const [hovering, setHovering] = useState(false);
  const [transientState, setTransientState] = useState<DaraVideoState | null>("wave");
  const [tilt, setTilt] = useState<{ rx: number; ry: number }>({ rx: 0, ry: 0 });

  const [pergunta, setPergunta] = useState("");
  const [carregando, setCarregando] = useState(false);
  const [focusedChart, setFocusedChart] = useState<DaraSeriesSummary | null>(
    null,
  );
  const [mensagens, setMensagens] = useState<DaraMessage[]>([]);

  const corpoRef = useRef<HTMLDivElement | null>(null);
  const bottomRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const companionRef = useRef<HTMLDivElement | null>(null);
  const poseTimerRef = useRef<number | undefined>(undefined);

  const rolarParaFim = useCallback(() => {
    window.requestAnimationFrame(() => {
      const el = corpoRef.current;
      if (el) {
        el.scrollTo({ top: el.scrollHeight, behavior: "smooth" });
      } else {
        bottomRef.current?.scrollIntoView({ behavior: "smooth", block: "end" });
      }
    });
  }, []);

  const triggerTransientState = useCallback(
    (nextState: DaraVideoState, durationMs = 4200) => {
      window.clearTimeout(poseTimerRef.current);
      setTransientState(nextState);
      poseTimerRef.current = window.setTimeout(() => {
        setTransientState(null);
      }, durationMs);
    },
    [],
  );

  // Aceno de boas-vindas inicial e limpeza do timer
  useEffect(() => {
    triggerTransientState("wave", 4200);
    return () => window.clearTimeout(poseTimerRef.current);
  }, [triggerTransientState]);

  const effectiveSnapshot = useMemo<DaraSnapshot>(() => {
    if (snapshot && snapshot.route === location.pathname) {
      return snapshot;
    }
    return {
      route: location.pathname,
      screenTitle: "Gestão HGB",
      filters: {},
      kpis: [],
      seriesSummary: [],
      updatedAt: new Date().toISOString(),
    };
  }, [snapshot, location.pathname]);

  const snapshotRef = useRef<DaraSnapshot>(effectiveSnapshot);
  useEffect(() => {
    snapshotRef.current = effectiveSnapshot;
  }, [effectiveSnapshot]);

  const tips = useMemo(
    () => buildTipsForSnapshot(effectiveSnapshot),
    [effectiveSnapshot],
  );

  const currentTip = tips[tipIndex % Math.max(1, tips.length)] ?? GENERAL_TIPS[0];

  // Limpa gráfico em foco e mostra uma fala contextual ao trocar de tela.
  useEffect(() => {
    setFocusedChart(null);
    setTipIndex(0);
    if (!nuvemSilenciada && !minimizada && !aberto) {
      setNuvemVisivel(true);
      triggerTransientState("wave", 3600);
    }
  }, [location.pathname, nuvemSilenciada, minimizada, aberto, triggerTransientState]);

  // Mostra a nuvem inicial e alterna mensagens + vídeos expressivos periodicamente.
  useEffect(() => {
    if (aberto || minimizada || nuvemSilenciada) {
      setNuvemVisivel(false);
      return;
    }

    const initialTimer = window.setTimeout(() => {
      setNuvemVisivel(true);
      triggerTransientState(tips[0]?.pose ?? "wave", 4200);
    }, CLOUD_INITIAL_DELAY_MS);

    const interval = window.setInterval(() => {
      setTipIndex((prev) => {
        if (tips.length <= 1) return 0;
        let next = Math.floor(Math.random() * tips.length);
        if (next === prev % tips.length) {
          next = (prev + 1) % tips.length;
        }
        const chosen = tips[next];
        if (chosen?.pose && chosen.pose !== "idle") {
          triggerTransientState(chosen.pose, 4600);
        }
        return next;
      });
      setNuvemVisivel(true);
    }, CLOUD_ROTATE_MS);

    return () => {
      window.clearTimeout(initialTimer);
      window.clearInterval(interval);
    };
  }, [aberto, minimizada, nuvemSilenciada, tips, triggerTransientState]);

  // Movimento sutil de perspectiva acompanhando o cursor do mouse perto da Dara.
  useEffect(() => {
    if (aberto || minimizada) {
      setTilt({ rx: 0, ry: 0 });
      return;
    }
    const onMove = (e: MouseEvent) => {
      const el = companionRef.current;
      if (!el) return;
      const rect = el.getBoundingClientRect();
      const cx = rect.left + rect.width * 0.5;
      const cy = rect.top + rect.height * 0.5;
      const dx = (e.clientX - cx) / 480;
      const dy = (e.clientY - cy) / 480;
      const clampedX = Math.max(-1, Math.min(1, dx));
      const clampedY = Math.max(-1, Math.min(1, dy));
      setTilt({
        ry: Number((clampedX * 5).toFixed(2)),
        rx: Number((-clampedY * 3).toFixed(2)),
      });
    };
    window.addEventListener("mousemove", onMove, { passive: true });
    return () => window.removeEventListener("mousemove", onMove);
  }, [aberto, minimizada]);

  const mood = useMemo<AvatarMood>(() => {
    if (carregando) return "analisando";
    const lastAssistant = [...mensagens]
      .reverse()
      .find((m) => m.role === "assistant");
    if (lastAssistant) {
      if (lastAssistant.error) return "alerta";
      if (
        lastAssistant.response?.status === "alerta" ||
        (lastAssistant.response?.alerts.length ?? 0) > 0
      ) {
        return "alerta";
      }
      return "idle";
    }
    const hasAlertKpi = effectiveSnapshot.kpis.some(
      (k) => k.status === "perigo" || k.status === "alerta",
    );
    return hasAlertKpi ? "alerta" : "idle";
  }, [carregando, mensagens, effectiveSnapshot.kpis]);

  const activeState: DaraVideoState = carregando
    ? "thinking"
    : hovering
      ? "wave"
      : transientState
        ? transientState
        : nuvemVisivel && currentTip.tone === "alerta"
          ? "alert"
          : "idle";

  const enviarPergunta = useCallback(
    async (
      texto: string,
      mode: DaraActionMode = "duvida",
      chartOverride?: DaraSeriesSummary | null,
    ) => {
      const cleanQuestion = texto.trim();
      if (!cleanQuestion) return;

      const targetChart =
        chartOverride !== undefined ? chartOverride : focusedChart;

      const userMsg: DaraMessage = {
        id: createId(),
        role: "user",
        text: cleanQuestion,
        mode,
        chartTitle: targetChart?.chartTitle,
        timestamp: new Date().toLocaleTimeString("pt-BR", {
          hour: "2-digit",
          minute: "2-digit",
        }),
      };

      setMensagens((prev) => [...prev, userMsg]);
      setCarregando(true);
      rolarParaFim();

      const startedAt = Date.now();
      try {
        const res = await askDara({
          question: cleanQuestion,
          mode,
          snapshot: snapshotRef.current,
          focusedChart: targetChart ?? null,
        });

        // Pausa mínima natural para a Dara olhar o tablet antes de começar a digitar.
        const elapsed = Date.now() - startedAt;
        const minThinkMs = 620;
        if (elapsed < minThinkMs) {
          await new Promise((r) => window.setTimeout(r, minThinkMs - elapsed));
        }

        const assistantMsg: DaraMessage = {
          id: createId(),
          role: "assistant",
          response: res,
          timestamp: new Date().toLocaleTimeString("pt-BR", {
            hour: "2-digit",
            minute: "2-digit",
          }),
        };
        setMensagens((prev) => [...prev, assistantMsg]);
      } catch (err) {
        const msg =
          err instanceof Error && err.message
            ? err.message
            : "Não foi possível consultar a Dara agora. Tente novamente em instantes.";
        const errorMsg: DaraMessage = {
          id: createId(),
          role: "assistant",
          error: msg,
          retryPayload: {
            question: cleanQuestion,
            mode,
            focusedChart: targetChart ?? null,
          },
          timestamp: new Date().toLocaleTimeString("pt-BR", {
            hour: "2-digit",
            minute: "2-digit",
          }),
        };
        setMensagens((prev) => [...prev, errorMsg]);
      } finally {
        setCarregando(false);
      }
    },
    [focusedChart],
  );

  const enviarRef = useRef(enviarPergunta);
  useEffect(() => {
    enviarRef.current = enviarPergunta;
  }, [enviarPergunta]);

  // Escuta ações disparadas por gráficos e atalhos das páginas (ex.: "Explicar gráfico").
  useEffect(() => {
    return subscribeDaraActions((req) => {
      setMinimizada(false);
      if (req.openDrawer !== false) {
        setAberto(true);
      }
      const nextChart = req.focusedChart ?? null;
      setFocusedChart(nextChart);
      const fallbackQuestion = nextChart
        ? `Explique o gráfico "${nextChart.chartTitle}" e destaque os principais pontos.`
        : "Analise os indicadores atuais desta tela.";
      void enviarRef.current(
        req.question || fallbackQuestion,
        req.mode,
        nextChart,
      );
    });
  }, []);

  // Fecha com Escape quando o drawer está aberto.
  useEffect(() => {
    if (!aberto) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setAberto(false);
    };
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [aberto]);

  // Mantém a conversa rolada para o final.
  useEffect(() => {
    if (!aberto) return;
    rolarParaFim();
  }, [aberto, mensagens, carregando, rolarParaFim]);

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    if (carregando || !pergunta.trim()) return;
    const q = pergunta;
    setPergunta("");
    void enviarPergunta(
      q,
      focusedChart ? "explicar_grafico" : inferModeFromQuestion(q),
      focusedChart,
    );
  };

  const limparConversa = () => {
    setMensagens([]);
    setFocusedChart(null);
    inputRef.current?.focus();
  };

  const proximaFala = () => {
    const nextIdx = (tipIndex + 1) % Math.max(1, tips.length);
    setTipIndex(nextIdx);
    const nextTip = tips[nextIdx];
    triggerTransientState(nextTip?.pose ?? "alert", 4200);
  };

  const acionarNuvem = () => {
    setAberto(true);
    if (currentTip.mode && currentTip.question) {
      setFocusedChart(null);
      void enviarPergunta(currentTip.question, currentTip.mode, null);
    }
  };

  const kpiCount = effectiveSnapshot.kpis.length;
  const chartCount = effectiveSnapshot.seriesSummary.length;

  return (
    <>
      {minimizada ? (
        <button
          type="button"
          className={`dara-fab sem-imprimir mood-${mood}`}
          onClick={() => {
            setMinimizada(false);
            setNuvemSilenciada(false);
            triggerTransientState("wave", 3800);
          }}
          aria-expanded={aberto}
          aria-controls="dara-drawer"
          title="Mostrar Dara"
        >
          <img src={POSTER_SRC.idle} alt="" className="dara-fab-img" />
          <span className="dara-fab-label">Dara</span>
          <span
            className={`dara-status-dot mood-${mood}`}
            aria-label={MOOD_LABEL[mood]}
          />
        </button>
      ) : (
        <div
          ref={companionRef}
          className={`dara-companion sem-imprimir mood-${mood}`}
          aria-label="Assistente Dara"
        >
          {nuvemVisivel && !aberto && (
            <div
              key={`${location.pathname}-${tipIndex}`}
              className={`dara-nuvem ${currentTip.tone === "alerta" ? "tom-alerta" : ""}`}
              role="status"
              aria-live="polite"
            >
              <div className="dara-nuvem-topo">
                <div className="dara-nuvem-controles">
                  <button
                    type="button"
                    className="dara-nuvem-icon-btn"
                    onClick={proximaFala}
                    title="Outra dica da Dara"
                    aria-label="Outra dica da Dara"
                  >
                    ↻
                  </button>
                  <button
                    type="button"
                    className="dara-nuvem-icon-btn"
                    onClick={() => {
                      setNuvemVisivel(false);
                      setNuvemSilenciada(true);
                    }}
                    title="Ocultar balão de fala"
                    aria-label="Ocultar balão de fala"
                  >
                    ×
                  </button>
                </div>
              </div>
              <p className="dara-nuvem-texto" onClick={acionarNuvem}>
                {currentTip.text}
              </p>
              {currentTip.actionLabel && (
                <button
                  type="button"
                  className="dara-nuvem-acao"
                  onClick={acionarNuvem}
                >
                  {currentTip.actionLabel} →
                </button>
              )}
              <span className="dara-nuvem-cauda" aria-hidden="true" />
            </div>
          )}

          <div className="dara-personagem-wrap">
            <button
              type="button"
              className="dara-minimizar-btn"
              onClick={() => setMinimizada(true)}
              title="Recolher Dara"
              aria-label="Recolher avatar da Dara"
            >
              −
            </button>

            <button
              type="button"
              className={`dara-personagem-btn mood-${mood}`}
              onClick={() => setAberto((v) => !v)}
              onMouseEnter={() => setHovering(true)}
              onMouseLeave={() => setHovering(false)}
              aria-expanded={aberto}
              aria-controls="dara-drawer"
              title={`Conversar com a Dara (${MOOD_LABEL[mood]})`}
            >
              <span className={`dara-aura mood-${mood}`} aria-hidden="true" />
              <DaraVideoStack
                state={activeState}
                className="dara-personagem-stack"
                style={{
                  transform: `perspective(600px) rotateY(${tilt.ry}deg) rotateX(${tilt.rx}deg)`,
                }}
              />
              <span className="dara-sombra" aria-hidden="true" />
              <span className={`dara-etiqueta-chao mood-${mood}`}>
                <i className={`dara-status-dot mood-${mood}`} aria-hidden="true" />
                Dara
              </span>
            </button>
          </div>
        </div>
      )}

      {aberto && (
        <div
          className="gaveta-fundo dara-gaveta-fundo sem-imprimir"
          onClick={() => setAberto(false)}
          role="presentation"
        >
          <section
            id="dara-drawer"
            className="gaveta dara-gaveta"
            role="dialog"
            aria-modal="true"
            aria-label="Dara · Assistente HGB"
            onClick={(e) => e.stopPropagation()}
          >
            <header className="dara-header">
              <div className="dara-header-main">
                <DaraPortraitStage mood={mood} />
                <div className="dara-header-info">
                  <div className="dara-titulo-linha">
                    <h2>Dara · Assistente HGB</h2>
                    <span className={`dara-mood-chip mood-${mood}`}>
                      <i className={`dara-status-dot mood-${mood}`} aria-hidden="true" />
                      {MOOD_LABEL[mood]}
                    </span>
                  </div>
                  <div className="dara-contexto-linha">
                    <span className="dara-tela-nome" title={effectiveSnapshot.screenTitle}>
                      {effectiveSnapshot.screenTitle}
                      {effectiveSnapshot.tab ? ` · ${effectiveSnapshot.tab}` : ""}
                    </span>
                  </div>
                  <div className="dara-meta-chips">
                    <span className="chip chip-neutro">
                      {kpiCount} {kpiCount === 1 ? "indicador" : "indicadores"}
                    </span>
                    <span className="chip chip-neutro">
                      {chartCount} {chartCount === 1 ? "gráfico" : "gráficos"}
                    </span>
                    <span className="chip chip-ok" title="Nenhum dado pessoal de paciente é enviado">
                      Protegido · LGPD
                    </span>
                  </div>
                </div>
              </div>
              <button
                type="button"
                className="dara-fechar"
                onClick={() => setAberto(false)}
                aria-label="Fechar assistente Dara"
                title="Fechar (Esc)"
              >
                ×
              </button>
            </header>

            {focusedChart && (
              <div className="dara-foco-barra">
                <span className="dara-foco-texto">
                  Gráfico em foco: <b>{focusedChart.chartTitle}</b>
                </span>
                <button
                  type="button"
                  className="dara-foco-limpar"
                  onClick={() => setFocusedChart(null)}
                  title="Remover foco do gráfico"
                  aria-label="Remover foco do gráfico"
                >
                  ×
                </button>
              </div>
            )}

            <div className="dara-acoes-rapidas" aria-label="Ações rápidas">
              {QUICK_ACTIONS.map((acao) => (
                <button
                  key={acao.mode}
                  type="button"
                  className="dara-acao-btn"
                  disabled={carregando}
                  onClick={() => {
                    setFocusedChart(null);
                    void enviarPergunta(acao.question, acao.mode, null);
                  }}
                >
                  {acao.label}
                </button>
              ))}
            </div>

            <div className="gaveta-corpo dara-corpo" ref={corpoRef}>
              {mensagens.length === 0 && !carregando ? (
                <div className="dara-boas-vindas">
                  <p>
                    Olá! Sou a <b>Dara</b>, sua assistente no Gestão HGB.
                    Posso resumir os números desta tela, mostrar o que merece mais
                    atenção hoje ou explicar qualquer gráfico de forma simples.
                  </p>
                  <p className="muted">
                    Escolha uma opção acima, clique em <b>Explicar gráfico</b> nos
                    painéis ou digite sua pergunta abaixo.
                  </p>
                </div>
              ) : (
                <div className="dara-mensagens">
                  {mensagens.map((m, msgIdx) =>
                    m.role === "user" ? (
                      <div key={m.id} className="dara-msg-row is-user">
                        <div className="dara-msg dara-msg-user">
                          <div className="dara-msg-meta">
                            <span>{userLabel}</span>
                            {m.chartTitle && (
                              <span className="dara-msg-tag">
                                {m.chartTitle}
                              </span>
                            )}
                            <span>{m.timestamp}</span>
                          </div>
                          <p>{m.text}</p>
                        </div>
                        <span
                          className="dara-chat-avatar dara-chat-avatar-user"
                          title={usuario?.nome ?? "Você"}
                          aria-hidden="true"
                        >
                          {userInitials}
                        </span>
                      </div>
                    ) : (
                      <div key={m.id} className="dara-msg-row is-assistant">
                        <img
                          src={POSTER_SRC.idle}
                          alt="Dara"
                          className="dara-chat-avatar dara-chat-avatar-dara"
                          draggable={false}
                        />
                        <div className="dara-msg dara-msg-assistant">
                          <div className="dara-msg-meta">
                            <span>Dara</span>
                            <span>{m.timestamp}</span>
                          </div>

                          {m.error && (
                            <div className="aviso aviso-erro dara-erro-box">
                              <p>{m.error}</p>
                              {m.retryPayload && (
                                <button
                                  type="button"
                                  className="botao-mini"
                                  disabled={carregando}
                                  onClick={() => {
                                    if (!m.retryPayload) return;
                                    void enviarPergunta(
                                      m.retryPayload.question,
                                      m.retryPayload.mode,
                                      m.retryPayload.focusedChart,
                                    );
                                  }}
                                >
                                  Tentar novamente
                                </button>
                              )}
                            </div>
                          )}

                          {m.response && (
                            <TypedDaraReply
                              response={m.response}
                              animate={msgIdx === mensagens.length - 1}
                              disabled={carregando}
                              onProgress={rolarParaFim}
                              onSelectSuggestion={(sug) => {
                                const inferred = inferModeFromQuestion(sug);
                                void enviarPergunta(
                                  sug,
                                  inferred,
                                  inferred === "explicar_grafico" ? focusedChart : null,
                                );
                              }}
                            />
                          )}
                        </div>
                      </div>
                    ),
                  )}

                  {carregando && (
                    <div className="dara-msg-row is-assistant">
                      <img
                        src={POSTER_SRC.thinking}
                        alt="Dara"
                        className="dara-chat-avatar dara-chat-avatar-dara"
                        draggable={false}
                      />
                      <div className="dara-msg dara-msg-assistant dara-carregando">
                        <span className="dara-pulse-dots" aria-hidden="true">
                          <i />
                          <i />
                          <i />
                        </span>
                        <span>Dara está analisando os indicadores…</span>
                      </div>
                    </div>
                  )}
                  <div ref={bottomRef} />
                </div>
              )}
            </div>

            <footer className="dara-rodape">
              <p className="dara-lgpd-aviso">
                Apenas indicadores agregados são enviados — nunca digite nomes,
                CPF ou CNS.
              </p>
              <form className="dara-form" onSubmit={handleSubmit}>
                <input
                  ref={inputRef}
                  type="text"
                  value={pergunta}
                  onChange={(e) => setPergunta(e.target.value)}
                  placeholder="Pergunte sobre os indicadores desta tela…"
                  maxLength={500}
                  disabled={carregando}
                  aria-label="Pergunta para a Dara"
                />
                <button
                  type="submit"
                  className="primario"
                  disabled={carregando || !pergunta.trim()}
                >
                  Enviar
                </button>
              </form>
              <div className="dara-rodape-acoes">
                <button
                  type="button"
                  className="link dara-limpar-btn"
                  onClick={limparConversa}
                  disabled={
                    carregando || (mensagens.length === 0 && !focusedChart)
                  }
                >
                  Limpar conversa
                </button>
              </div>
            </footer>
          </section>
        </div>
      )}
    </>
  );
}
