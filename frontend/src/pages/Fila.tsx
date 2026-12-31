import { Fragment, useMemo, useState } from "react";
import { api, podeObservar, podeSapc } from "../api";
import { ChecksSapc, FichaSapc } from "../components/Sapc";
import { useAuth } from "../auth";
import { GraficoBarras, GraficoLinha, GraficoRosca, objParaLista } from "../components/graficos";
import { Cabecalho } from "../components/Layout";
import { Abas, BarraDividida, Barras, Campo, Card, Chip, Detalhe, Estado, FaixasEspera, Gaveta, Kpi, Multi, Paginador, Sparkline, Th, abreviaEsp, baixarCsv } from "../components/ui";
import { DaraFilterValue, DaraSeriesSummary, DaraSnapshot, requestDaraAction, summarizeChartSeries, useRegisterDaraSnapshot } from "../daraContext";
import { data, dataHora, hojeISO, inicioMesesAtras, int, mes, pct } from "../fmt";
import { useApi } from "../hooks";

type Aba = "geral" | "especialidades" | "pacientes" | "saidas";

const FILTROS_VAZIOS = {
  recorte: hojeISO(),
  especialidade: [] as string[],
  procedimento: [] as string[],
  situacao: [] as string[],
  prioridade: [] as string[],
  complexidade: [] as string[],
  sexo: [] as string[],
  ano_entrada: [] as string[],
  judicializada: "",
  cid: "",
  busca: "",
  idade_max: "",
  espera_min: "",
  espera_max: "",
};

const ROTULO_ATALHO: Record<string, (v: string) => string> = {
  idade_max: (v) => `até ${v} anos`,
  espera_min: (v) => `espera a partir de ${v} dias`,
  espera_max: (v) => `espera até ${v} dias`,
};

/** Lado da cirurgia, para diferenciar solicitações do mesmo paciente (ex.: catarata em cada olho). */
const lado = (l?: string | null) => (l && /^(direito|esquerdo|ambos)$/i.test(l) ? ` (${l.toLowerCase()})` : "");
const tomPrioridade = (p?: string) => (p === "VERMELHO" ? "perigo" : p === "AMARELO" ? "alerta" : p === "VERDE" ? "ok" : "neutro");

export default function Fila() {
  const { usuario } = useAuth();
  const [aba, setAba] = useState<Aba>("geral");
  const [f, setF] = useState(FILTROS_VAZIOS);
  const [verFiltros, setVerFiltros] = useState(false);
  const [pagina, setPagina] = useState(1);
  const [saidaIni, setSaidaIni] = useState(inicioMesesAtras(6));
  const [saidaFim, setSaidaFim] = useState(hojeISO());
  const [fichaId, setFichaId] = useState<number | null>(null);
  const [sapcId, setSapcId] = useState<number | null>(null);
  const [meses, setMeses] = useState(6);
  const [todasEsp, setTodasEsp] = useState(false);
  const [todosProc, setTodosProc] = useState(false);

  const params = { ...f, judicializada: f.judicializada || undefined };
  const opcoes = useApi<any>("/fila/opcoes");
  const ultimas = useApi<Record<string, any>>("/importacoes/ultimas");
  const atualizado = ultimas.dados?.fila?.referencia ?? ultimas.dados?.fila?.concluido_em;
  const resumo = useApi<any>(aba === "geral" || aba === "especialidades" ? "/fila/resumo" : null, params);
  const [ordem, setOrdem] = useState<{ campo: string; desc: boolean }>({ campo: "entrada", desc: false });
  const [porPagina, setPorPagina] = useState(25);
  const pacientes = useApi<any>(aba === "pacientes" ? "/fila/pacientes" : null, { ...params, pagina, por_pagina: porPagina, ordenar: ordem.campo, desc: ordem.desc });
  const [saidaVista, setSaidaVista] = useState<"analise" | "lista">("analise");
  const [saidaOrdem, setSaidaOrdem] = useState<{ campo: string; desc: boolean }>({ campo: "saida", desc: true });
  const [saidaPorPagina, setSaidaPorPagina] = useState(25);
  const saidas = useApi<any>(aba === "saidas" ? "/fila/saidas" : null, {
    ...params, inicio: saidaIni, fim: saidaFim, pagina, por_pagina: saidaVista === "lista" ? saidaPorPagina : 5,
    ordenar: saidaOrdem.campo, desc: saidaOrdem.desc,
  });

  const muda = (k: keyof typeof f, v: any) => {
    setF({ ...f, [k]: v });
    setPagina(1);
  };
  /** "Visualizar casos": aplica o filtro e abre a lista de pacientes. */
  const verCasos = (extra: Partial<typeof f>) => {
    setF({ ...f, ...extra });
    setPagina(1);
    setAba("pacientes");
  };
  const atalhos = (["idade_max", "espera_min", "espera_max"] as const).filter((k) => f[k] !== "");
  const ativos = Object.entries(f).filter(([k, v]) => k !== "recorte" && (Array.isArray(v) ? v.length : v)).length;
  const r = resumo.dados;
  const o = opcoes.dados ?? {};

  const daraSnapshot = useMemo<DaraSnapshot | null>(() => {
    const safeFilters: Record<string, DaraFilterValue> = { recorte: f.recorte };
    if (f.especialidade.length > 0) safeFilters.especialidade = f.especialidade;
    if (f.procedimento.length > 0) safeFilters.procedimento = f.procedimento;
    if (f.situacao.length > 0) safeFilters.situacao = f.situacao;
    if (f.prioridade.length > 0) safeFilters.prioridade = f.prioridade;
    if (f.complexidade.length > 0) safeFilters.complexidade = f.complexidade;
    if (f.sexo.length > 0) safeFilters.sexo = f.sexo;
    if (f.ano_entrada.length > 0) safeFilters.ano_entrada = f.ano_entrada;
    if (f.judicializada) safeFilters.judicializada = f.judicializada;
    if (f.cid) safeFilters.cid = f.cid;

    if (aba === "geral" && r) {
      const seriesSummary: DaraSeriesSummary[] = [];
      const evol = (r.evolucao ?? []).slice(-meses);
      if (evol.length > 0) {
        seriesSummary.push(summarizeChartSeries("Evolução da fila", "linha", evol, "mes", [{ key: "total", name: "Em fila" }]));
      }
      const flx = (r.fluxo ?? []).slice(-meses);
      if (flx.length > 0) {
        seriesSummary.push(
          summarizeChartSeries("Fluxo da fila (entradas e saídas)", "barras", flx, "mes", [
            { key: "entradas", name: "Entradas" },
            { key: "saidas", name: "Saídas" },
          ]),
        );
      }
      if (Array.isArray(r.por_especialidade) && r.por_especialidade.length > 0) {
        seriesSummary.push(
          summarizeChartSeries("Especialidades com maior fila", "barras", r.por_especialidade, "especialidade", [
            { key: "total", name: "Pacientes" },
          ]),
        );
      }
      if (Array.isArray(r.faixas_espera) && r.faixas_espera.length > 0) {
        seriesSummary.push(
          summarizeChartSeries("Distribuição do tempo de espera", "faixas", r.faixas_espera, "rotulo", [
            { key: "total", name: "Pacientes" },
          ]),
        );
      }
      const prioLista = objParaLista(r.prioridade);
      if (prioLista.length > 0) {
        seriesSummary.push(
          summarizeChartSeries("Prioridade de risco", "rosca", prioLista, "nome", [{ key: "valor", name: "Pacientes" }]),
        );
      }
      return {
        route: "/fila",
        screenTitle: "Fila Cirúrgica — Visão geral",
        tab: "geral",
        filters: safeFilters,
        kpis: [
          { label: "Pacientes em fila", value: r.total ?? null },
          { label: "Aguardando cirurgia", value: r.aguardando_cirurgia ?? null },
          { label: "Aguardando melhora clínica", value: r.aguardando_melhora ?? null },
          { label: `Entradas até ${r.entradas_antigas?.ate_ano ?? "antigas"}`, value: r.entradas_antigas?.total ?? null, status: "alerta" },
          { label: "Pacientes até 18 anos", value: r.ate_18_anos ?? null },
          { label: "Mediana de espera", value: r.mediana_espera_dias ?? null, unit: "dias" },
          { label: "Judicializados", value: r.judicializados ?? null, status: r.judicializados > 0 ? "alerta" : "ok" },
          { label: "Especialidades com fila", value: r.especialidades ?? null },
        ],
        seriesSummary,
        updatedAt: new Date().toISOString(),
      };
    }

    if (aba === "especialidades" && r) {
      const seriesSummary: DaraSeriesSummary[] = [];
      if (Array.isArray(r.por_especialidade) && r.por_especialidade.length > 0) {
        seriesSummary.push(
          summarizeChartSeries("Fila por especialidade", "barras", r.por_especialidade, "especialidade", [
            { key: "total", name: "Pacientes" },
            { key: "mediana_dias", name: "Mediana (dias)" },
          ]),
        );
      }
      if (Array.isArray(r.procedimentos) && r.procedimentos.length > 0) {
        seriesSummary.push(
          summarizeChartSeries("Procedimentos mais demandados", "barras", r.procedimentos, "procedimento", [
            { key: "total", name: "Pacientes" },
          ]),
        );
      }
      if (Array.isArray(r.tempo_ate_cirurgia) && r.tempo_ate_cirurgia.length > 0) {
        seriesSummary.push(
          summarizeChartSeries("Tempo médio até a cirurgia por especialidade", "barras", r.tempo_ate_cirurgia, "especialidade", [
            { key: "media_dias", name: "Média (dias)" },
            { key: "operados", name: "Operados" },
          ]),
        );
      }
      return {
        route: "/fila",
        screenTitle: "Fila Cirúrgica — Especialidades e procedimentos",
        tab: "especialidades",
        filters: safeFilters,
        kpis: [
          { label: "Pacientes em fila", value: r.total ?? null },
          { label: "Especialidades com fila", value: r.especialidades ?? null },
          { label: "Mediana de espera", value: r.mediana_espera_dias ?? null, unit: "dias" },
        ],
        seriesSummary,
        updatedAt: new Date().toISOString(),
      };
    }

    if (aba === "saidas" && saidas.dados) {
      const sd = saidas.dados;
      const seriesSummary: DaraSeriesSummary[] = [];
      if (Array.isArray(sd.por_mes) && sd.por_mes.length > 0) {
        seriesSummary.push(
          summarizeChartSeries("Evolução das saídas da fila", "barras", sd.por_mes, "mes", [
            { key: "cirurgias", name: "Cirurgias realizadas" },
            { key: "outros", name: "Outros encerramentos" },
          ]),
        );
      }
      const motivos = objParaLista(sd.por_motivo);
      if (motivos.length > 0) {
        seriesSummary.push(
          summarizeChartSeries("Motivos de saída da fila", "barras", motivos, "nome", [
            { key: "valor", name: "Encerramentos" },
          ]),
        );
      }
      if (Array.isArray(sd.por_especialidade) && sd.por_especialidade.length > 0) {
        seriesSummary.push(
          summarizeChartSeries("Saídas por especialidade", "barras", sd.por_especialidade, "especialidade", [
            { key: "saidas", name: "Saídas" },
            { key: "cirurgias", name: "Cirurgias" },
          ]),
        );
      }
      return {
        route: "/fila",
        screenTitle: "Fila Cirúrgica — Saídas",
        tab: "saidas",
        filters: { ...safeFilters, inicio: saidaIni, fim: saidaFim },
        kpis: [
          { label: "Saídas no período", value: sd.total ?? null },
          { label: "Cirurgias realizadas", value: sd.cirurgias_realizadas ?? null, status: "ok" },
          { label: "Outros encerramentos", value: sd.outros_encerramentos ?? null, status: "alerta" },
          { label: "Tempo médio até a cirurgia", value: sd.tempo_medio_ate_cirurgia_dias ?? null, unit: "dias" },
          { label: "Tempo mediano até a cirurgia", value: sd.tempo_mediano_ate_cirurgia_dias ?? null, unit: "dias" },
        ],
        seriesSummary,
        updatedAt: new Date().toISOString(),
      };
    }

    return null;
  }, [
    aba, r, saidas.dados, meses, saidaIni, saidaFim,
    f.recorte, f.especialidade, f.procedimento, f.situacao, f.prioridade, f.complexidade, f.sexo, f.ano_entrada, f.judicializada, f.cid,
  ]);

  useRegisterDaraSnapshot(daraSnapshot);

  async function exportar() {
    const lote = { ...params, por_pagina: 10000, ordenar: ordem.campo, desc: ordem.desc };
    const d = await api<any>("/fila/pacientes", { params: { ...lote, pagina: 1 } });
    let itens = d.itens;
    for (let p = 2; p <= d.paginas; p++) itens = itens.concat((await api<any>("/fila/pacientes", { params: { ...lote, pagina: p } })).itens);
    baixarCsv(`fila-cirurgica-${f.recorte}.csv`, itens);
  }
  async function exportarSaidas() {
    const lote = { ...params, inicio: saidaIni, fim: saidaFim, por_pagina: 10000, ordenar: saidaOrdem.campo, desc: saidaOrdem.desc };
    const d = await api<any>("/fila/saidas", { params: { ...lote, pagina: 1 } });
    let itens = d.lista.itens;
    for (let p = 2; p <= d.lista.paginas; p++) itens = itens.concat((await api<any>("/fila/saidas", { params: { ...lote, pagina: p } })).lista.itens);
    baixarCsv(`saidas-fila-${saidaIni}-a-${saidaFim}.csv`, itens);
  }
  const ordenarSaidas = (campo: string) => {
    setSaidaOrdem((o) => ({ campo, desc: o.campo === campo ? !o.desc : campo === "saida" || campo === "espera" }));
    setPagina(1);
  };
  const periodo = (ini: string) => { setSaidaIni(ini); setSaidaFim(hojeISO()); setPagina(1); };
  const ordenarPor = (campo: string) => {
    setOrdem((o) => ({ campo, desc: o.campo === campo ? !o.desc : campo === "espera" || campo === "idade" }));
    setPagina(1);
  };

  return (
    <>
      <Cabecalho
        titulo="Fila Cirúrgica"
        sub={<>{atualizado ? <>Atualizado em {dataHora(atualizado)} · </> : null}Recorte em {data(f.recorte)} · {ativos ? `${ativos} filtro(s) aplicado(s)` : "todos os filtros"}</>}
        acoes={
          <>
            <button
              type="button"
              className="dara-atalho sem-imprimir"
              onClick={() =>
                requestDaraAction({
                  question: "Resuma a situação atual da Fila Cirúrgica, destacando volume, tempo de espera, especialidades críticas e fluxo.",
                  mode: "resumo",
                  openDrawer: true,
                })
              }
            >
              Resumo Dara
            </button>
            <button onClick={() => window.print()}>Imprimir / PDF</button>
            {ativos > 0 && <button onClick={() => setF({ ...FILTROS_VAZIOS, recorte: f.recorte })}>Limpar filtros</button>}
            <button className={verFiltros ? "ativo" : ""} onClick={() => setVerFiltros(!verFiltros)}>Filtros {ativos ? `(${ativos})` : ""}</button>
          </>
        }
      />
      <Abas<Aba>
        abas={[["geral", "Visão geral"], ["especialidades", "Especialidades e procedimentos"], ["pacientes", "Pacientes em fila"], ["saidas", "Saídas"]]}
        ativa={aba}
        onChange={(a) => { setAba(a); setPagina(1); }}
      />
      {verFiltros && (
        <div className="filtros">
          <Campo rotulo="Recorte da fila"><input type="date" value={f.recorte} onChange={(e) => muda("recorte", e.target.value)} /></Campo>
          <Multi rotulo="Especialidade" opcoes={o.especialidade ?? []} valor={f.especialidade} onChange={(v) => muda("especialidade", v)} />
          <Multi rotulo="Status" opcoes={o.situacao ?? []} valor={f.situacao} onChange={(v) => muda("situacao", v)} />
          <Multi rotulo="Ano de entrada" opcoes={(o.ano_entrada ?? []).map(String)} valor={f.ano_entrada} onChange={(v) => muda("ano_entrada", v)} />
          <Multi rotulo="Procedimento" opcoes={o.procedimento ?? []} valor={f.procedimento} onChange={(v) => muda("procedimento", v)} />
          <Multi rotulo="Prioridade" opcoes={o.prioridade ?? []} valor={f.prioridade} onChange={(v) => muda("prioridade", v)} />
          <Multi rotulo="Complexidade" opcoes={o.complexidade ?? []} valor={f.complexidade} onChange={(v) => muda("complexidade", v)} />
          <Multi rotulo="Sexo" opcoes={o.sexo ?? []} valor={f.sexo} onChange={(v) => muda("sexo", v)} />
          <Campo rotulo="Judicializado">
            <select value={f.judicializada} onChange={(e) => muda("judicializada", e.target.value)}>
              <option value="">Todos</option><option value="true">Sim</option><option value="false">Não</option>
            </select>
          </Campo>
          <Campo rotulo="CID"><input placeholder="Ex.: K80" value={f.cid} onChange={(e) => muda("cid", e.target.value)} /></Campo>
          <Campo rotulo="Paciente"><input placeholder="Nome, prontuário ou CNS" value={f.busca} onChange={(e) => muda("busca", e.target.value)} /></Campo>
        </div>
      )}

      {aba === "geral" && (
        <Estado carregando={resumo.carregando} erro={resumo.erro} vazio={r && r.total === 0 && !ativos}>
          {r && (
            <>
              <div className="grade-kpi grade-kpi-fila">
                <Kpi tom="hero" rotulo="Solicitações em fila" valor={int(r.total)} detalhe={`de ${int(r.pacientes)} pacientes`}
                  info="Solicitações com status de espera (aguardando cirurgia ou melhora clínica) na data do recorte, com os filtros aplicados. Um paciente com mais de uma cirurgia pedida, ou com os dois lados, conta uma vez em cada solicitação."
                  extra={<>
                    <Sparkline valores={r.evolucao.slice(-meses).map((e: any) => e.total)} />
                    <BarraDividida classe="bd-hero" a={{ rotulo: "Cirurgia", valor: r.aguardando_cirurgia }} b={{ rotulo: "Melhora clínica", valor: r.aguardando_melhora }} />
                  </>} />
                <Kpi tom="alerta" rotulo={`Entradas até ${r.entradas_antigas.ate_ano}`} valor={int(r.entradas_antigas.total)} detalhe={`${pct(r.total ? (100 * r.entradas_antigas.total) / r.total : null)} da fila atual`}
                  info={`Pacientes ainda em fila que entraram até ${r.entradas_antigas.ate_ano}. Mostra o estoque antigo que precisa de atenção.`}
                  acao={r.entradas_antigas.total ? { onClick: () => verCasos({ ano_entrada: (o.ano_entrada ?? []).filter((a: number) => a <= r.entradas_antigas.ate_ano).map(String) }) } : undefined} />
                <Kpi rotulo="Distribuição por sexo" valor={int((r.sexo?.Masculino ?? 0) + (r.sexo?.Feminino ?? 0))} detalhe="Sexo informado"
                  info="Pacientes em fila com sexo informado no SMSRio, divididos entre homens e mulheres."
                  extra={<BarraDividida classe="bd-sexo" a={{ rotulo: "H", valor: r.sexo?.Masculino ?? 0 }} b={{ rotulo: "M", valor: r.sexo?.Feminino ?? 0 }} />} />
                <Kpi rotulo="Pacientes até 18 anos" valor={int(r.ate_18_anos)} detalhe={`${pct(r.total ? (100 * r.ate_18_anos) / r.total : null)} da fila`}
                  info="Pacientes em fila com até 18 anos completos na data do recorte, pela data de nascimento."
                  acao={r.ate_18_anos ? { onClick: () => verCasos({ idade_max: "18" }) } : undefined} />
                <Kpi rotulo="Mediana de espera" valor={<>{int(r.mediana_espera_dias)} <small>dias</small></>} detalhe="Tempo em fila"
                  info="Metade dos pacientes em fila espera menos que este número de dias e metade espera mais. Conta da data de entrada até o recorte." />
                <Kpi rotulo="Judicializados" valor={int(r.judicializados)} detalhe="Com ação judicial"
                  info="Pacientes em fila marcados como fila judicializada no SMSRio."
                  acao={r.judicializados ? { onClick: () => verCasos({ judicializada: "true" }) } : undefined} />
                <Kpi rotulo="Especialidades" valor={int(r.especialidades)} detalhe="Com pacientes no recorte"
                  info="Quantidade de especialidades com pelo menos um paciente em fila." />
              </div>
              <div className="grade-2">
                <Card titulo="Evolução da fila" subtitulo="Pacientes em fila no fim de cada mês · * mês em andamento" ampliavel
                  info="Estimativa histórica: conta quem já tinha entrado e ainda não tinha saído no último dia de cada mês. Encerramentos sem data de saída ficam de fora."
                  acoes={<select value={meses} onChange={(e) => setMeses(Number(e.target.value))} aria-label="Período"><option value={6}>6 meses</option><option value={12}>12 meses</option></select>}>
                  {(g) => <GraficoLinha altura={g ? 460 : 260} dados={r.evolucao.slice(-meses)} x="mes" rotuloX={mes} rotulos parcialUltimo daraTitulo="Evolução da fila cirúrgica" series={[{ chave: "total", nome: "Em fila" }]} />}
                </Card>
                <Card titulo="Fluxo da fila" subtitulo="Entradas e saídas (encerramentos) por mês · * mês em andamento" ampliavel
                  info="Entradas: solicitações pela data de entrada. Saídas: encerramentos (cirurgia realizada, óbito, sem indicação etc.) pela data da mudança de status.">
                  {(g) => <GraficoBarras altura={g ? 460 : 260} dados={r.fluxo.slice(-meses)} x="mes" rotuloX={mes} rotulos parcialUltimo daraTitulo="Fluxo da fila (entradas e saídas por mês)" series={[{ chave: "entradas", nome: "Entradas" }, { chave: "saidas", nome: "Saídas", cor: "#C79A4B" }]} />}
                </Card>
                <Card titulo="Especialidades com maior fila" subtitulo="Pacientes e participação na fila · clique para filtrar" ampliavel
                  info="Pacientes em fila por especialidade e o percentual de cada uma no total."
                  acoes={r.por_especialidade.length > 8 && <button className="link" onClick={() => setTodasEsp(!todasEsp)}>{todasEsp ? "Menos linhas" : "Mais linhas"}</button>}>
                  {(g) => <Barras itens={(todasEsp || g ? r.por_especialidade : r.por_especialidade.slice(0, 8)).map((e: any) => ({
                    rotulo: e.especialidade, valor: e.total,
                    extra: <small className="muted"> ({Math.round((100 * e.total) / (r.total || 1))}%)</small>,
                    onClick: () => muda("especialidade", [e.especialidade]),
                  }))} />}
                </Card>
                <Card titulo="Distribuição do tempo de espera" subtitulo="Pacientes em fila por tempo de espera · clique para ver os casos"
                  info="Dias desde a data de entrada até o recorte. Verde até 90 dias, azul até 180, âmbar até 1 ano e vermelho acima de 1 ano.">
                  <FaixasEspera faixas={r.faixas_espera} onClick={(x) => verCasos({ espera_min: String(x.min), espera_max: x.max === null ? "" : String(x.max) })} />
                </Card>
                <Card titulo="Prioridade de risco" subtitulo="Classificação informada na regulação" ampliavel className="largura-total"
                  info="Cor de prioridade informada no SMSRio. 'Sem informação' indica que o campo veio vazio.">
                  {(g) => <GraficoRosca dados={objParaLista(r.prioridade)} altura={g ? 420 : 240} daraTitulo="Prioridade de risco na fila cirúrgica" />}
                </Card>
              </div>
            </>
          )}
        </Estado>
      )}

      {aba === "especialidades" && (
        <Estado carregando={resumo.carregando} erro={resumo.erro}>
          {r && (
            <div className="grade-2">
              <Card titulo="Especialidades por ano de entrada" subtitulo="Pacientes em fila hoje, pelo ano em que entraram · clique numa célula para ver os pacientes"
                className="largura-total" ampliavel
                info="Cada linha é uma especialidade e cada coluna o ano de entrada na fila. Quanto mais escura a célula, mais pacientes. Total e % mostram o tamanho da especialidade na fila atual.">
                {() => <MatrizAno r={r} onCelula={(esp, ano) => verCasos({ especialidade: esp ? [esp] : f.especialidade, ano_entrada: ano ? [String(ano)] : [] })} />}
              </Card>
              <Card titulo="Procedimentos mais demandados" subtitulo="Pacientes e participação na fila · clique para ver os casos" className="largura-total" ampliavel
                info="Pacientes em fila por procedimento solicitado, com o percentual de cada um no total e a especialidade a que pertence."
                acoes={r.procedimentos.length > 15 && <button className="link" onClick={() => setTodosProc(!todosProc)}>{todosProc ? "Menos linhas" : `Mais linhas (${r.procedimentos.length})`}</button>}>
                {(g) => <Barras classe="barras-largas" itens={(todosProc || g ? r.procedimentos : r.procedimentos.slice(0, 15)).map((p: any) => ({
                  rotulo: p.procedimento, detalhe: p.especialidade, valor: p.total,
                  extra: <small className="muted"> ({pct((100 * p.total) / (r.total || 1))})</small>,
                  onClick: () => verCasos({ procedimento: [p.procedimento] }),
                }))} />}
              </Card>
              <Card titulo="Mediana de espera por especialidade" subtitulo="Pacientes que continuam na fila · dias" ampliavel
                info="Metade dos pacientes da especialidade espera menos que este número de dias e metade espera mais. Conta da data de entrada até o recorte.">
                {() => <Barras classe="barras-medias tom-alerta" itens={[...r.por_especialidade].sort((x: any, y: any) => y.mediana_dias - x.mediana_dias).map((e: any) => ({
                  rotulo: e.especialidade, valor: e.mediana_dias, sufixo: " d",
                  extra: <small className="muted"> · {int(e.total)} pac.</small>,
                  onClick: () => muda("especialidade", [e.especialidade]),
                }))} />}
              </Card>
              <Card titulo="Tempo médio até a cirurgia" subtitulo="Somente casos operados até o recorte · dias" ampliavel
                info="Média de dias entre a entrada na fila e a cirurgia, para quem saiu da fila com cirurgia realizada (no serviço ou em outra unidade) até a data do recorte.">
                {() => r.tempo_ate_cirurgia.length
                  ? <Barras classe="barras-medias" itens={r.tempo_ate_cirurgia.map((e: any) => ({
                      rotulo: e.especialidade, valor: e.media_dias, sufixo: " d",
                      extra: <small className="muted"> · {int(e.operados)} op.</small>,
                    }))} />
                  : <p className="muted">Nenhuma cirurgia realizada registrada até o recorte.</p>}
              </Card>
            </div>
          )}
        </Estado>
      )}

      {aba === "pacientes" && (
        <Card titulo="Pacientes em fila"
          subtitulo={<>{ROTULO_ORDEM[ordem.campo]}{ordem.desc ? " (decrescente)" : ""} · clique na linha para abrir a ficha.
            {ativos > 0 && <span className="filtro-ativo"> Filtro aplicado: {[
              ...f.especialidade, ...f.procedimento, ...(f.ano_entrada.length ? [`entrada em ${f.ano_entrada.join(", ")}`] : []),
              ...(f.judicializada === "true" ? ["judicializados"] : []), ...atalhos.map((k) => ROTULO_ATALHO[k](f[k])),
            ].join(" · ") || `${ativos} filtro(s)`} · <button className="link" onClick={() => setF({ ...FILTROS_VAZIOS, recorte: f.recorte })}>limpar</button></span>}</>}
          acoes={<button onClick={exportar}>Exportar CSV</button>}>
          <Estado carregando={pacientes.carregando} erro={pacientes.erro}>
            {pacientes.dados && (
              <>
                <div className="legenda-lista">
                  <span><i className="amostra antiga" /> Entrada até {pacientes.dados.ano_antigo}</span>
                  <span><i className="amostra judicial" /> Judicializado</span>
                  <span>Clique no título da coluna para ordenar</span>
                </div>
                <div className="tabela-rolagem">
                  <table className="tabela lista-fila lista-fila-compacta">
                    <thead><tr>
                      <Th campo="posicao" ordem={ordem} onClick={ordenarPor} info="Posição do paciente na fila do procedimento no SMSRio. Pacientes de procedimentos diferentes podem ter a mesma posição.">Posição</Th>
                      <Th campo="idade" ordem={ordem} onClick={ordenarPor} info="Nome, sexo e idade. Clique para ordenar pela idade.">Paciente</Th>
                      <Th campo="procedimento" ordem={ordem} onClick={ordenarPor}>Procedimento</Th>
                      <Th campo="especialidade" ordem={ordem} onClick={ordenarPor}>Especialidade</Th>
                      <Th campo="entrada" ordem={ordem} onClick={ordenarPor} info="Data de entrada na fila e dias de espera até hoje.">Entrada</Th>
                      <th>Prioridade</th>
                      <th className="col-check" title="Risco cirúrgico (SAPC)">Risco</th>
                      <th className="col-check" title="Exames pré-operatórios (SAPC)">Exames PO</th>
                      <th className="col-check" title="Consultas pré-operatórias (SAPC)">Consultas PO</th>
                      <th className="col-obs">Obs.</th>
                    </tr></thead>
                    <tbody>
                      {pacientes.dados.itens.map((p: any, i: number, lista: any[]) => {
                        const ano = Number(String(p.data_entrada).slice(0, 4));
                        const novoBloco = ordem.campo === "entrada" && (i === 0 || Number(String(lista[i - 1].data_entrada).slice(0, 4)) !== ano);
                        const n = pacientes.dados.por_ano[String(ano)] ?? 0;
                        return (
                          <Fragment key={p.id}>
                            {novoBloco && <tr className="bloco-ano"><td colSpan={10}><b>{ano}</b> {int(n)} paciente{n === 1 ? "" : "s"} no bloco</td></tr>}
                            <tr className={`linha-paciente ${ano <= pacientes.dados.ano_antigo ? "antiga" : ""} ${p.judicializada ? "judicial" : ""}`} onClick={() => setFichaId(p.id)} title="Abrir ficha do paciente">
                              <td className="num col-pos" data-rotulo="Posição">{p.ordem ?? "—"}</td>
                              <td className="col-paciente" data-rotulo="Paciente">
                                <b className="nome-paciente" title={p.nome}>{p.nome}</b>
                                <span className="sub-paciente">
                                  <span className={`etiqueta sexo-${p.sexo?.[0] ?? "x"}`}>{p.sexo?.[0] === "M" ? "H" : p.sexo?.[0] === "F" ? "M" : "—"}</span>
                                  <span>{p.idade ?? "—"} anos</span>
                                  {p.judicializada && <Chip tom="perigo">Judicial</Chip>}
                                  {p.situacao === "melhora_clinica" && <Chip tom="alerta">Melhora clínica</Chip>}
                                </span>
                              </td>
                              <td className="trunc col-proc" data-rotulo="Procedimento" title={p.procedimento + lado(p.lateralidade)}>{p.procedimento}{lado(p.lateralidade)}</td>
                              <td className="sem-quebra col-esp" data-rotulo="Especialidade" title={p.especialidade}>{abreviaEsp(p.especialidade)}</td>
                              <td className="col-entrada sem-quebra" data-rotulo="Entrada">{data(p.data_entrada)} <Chip tom={p.espera_dias > 365 ? "perigo" : p.espera_dias > 180 ? "alerta" : "neutro"}>{int(p.espera_dias)} d</Chip></td>
                              <td className="col-prio" data-rotulo="Prioridade" title={p.prioridade ?? undefined}>{!p.prioridade || p.prioridade === "SEM INFORMAÇÃO" ? <span className="muted">—</span> : <Chip tom={tomPrioridade(p.prioridade)}>{p.prioridade}</Chip>}</td>
                              <ChecksSapc s={p.sapc} onAbrir={() => setSapcId(p.id)} />
                              <td className="col-obs" data-rotulo="Obs."><span className={`icone-obs ${p.observacoes ? "tem" : ""}`} title={p.observacoes ? `${p.observacoes} observação(ões)` : "Sem observações · abrir ficha"}>
                                <svg viewBox="0 0 20 20" width="15" height="15" aria-hidden="true"><path d="M4 4h12a1 1 0 0 1 1 1v8a1 1 0 0 1-1 1H9l-4 3v-3H4a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1z" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinejoin="round" /></svg>
                                {p.observacoes > 0 && <b>{p.observacoes}</b>}
                              </span></td>
                            </tr>
                          </Fragment>
                        );
                      })}
                      {pacientes.dados.itens.length === 0 && <tr><td colSpan={10} className="vazio">Nenhum paciente com estes filtros.</td></tr>}
                    </tbody>
                  </table>
                </div>
                <div className="rodape-lista">
                  <label className="muted">Linhas por página{" "}
                    <select value={porPagina} onChange={(e) => { setPorPagina(Number(e.target.value)); setPagina(1); }}>
                      {[25, 50, 100].map((n) => <option key={n} value={n}>{n}</option>)}
                    </select>
                  </label>
                  <Paginador {...pacientes.dados} onChange={setPagina} />
                </div>
              </>
            )}
          </Estado>
        </Card>
      )}

      {aba === "saidas" && (
        <>
          <div className="filtros filtros-inline barra-periodo">
            <div className="botoes-vista">
              <button className={saidaVista === "analise" ? "ativo" : ""} onClick={() => { setSaidaVista("analise"); setPagina(1); }}>Análise das saídas</button>
              <button className={saidaVista === "lista" ? "ativo" : ""} onClick={() => { setSaidaVista("lista"); setPagina(1); }}>Listagem de saídas</button>
            </div>
            <Campo rotulo="Saídas de"><input type="date" value={saidaIni} onChange={(e) => { setSaidaIni(e.target.value); setPagina(1); }} /></Campo>
            <Campo rotulo="até"><input type="date" value={saidaFim} onChange={(e) => { setSaidaFim(e.target.value); setPagina(1); }} /></Campo>
            <div className="atalhos-periodo">
              {(() => {
                const ops: [string, string][] = [["Este mês", inicioMesesAtras(1)], ["3 meses", inicioMesesAtras(3)], ["6 meses", inicioMesesAtras(6)], ["12 meses", inicioMesesAtras(12)], ["Este ano", `${hojeISO().slice(0, 4)}-01-01`]];
                const ativo = saidaFim === hojeISO() ? ops.findIndex(([, ini]) => ini === saidaIni) : -1;
                return ops.map(([rot, ini], i) => <button key={rot} className={i === ativo ? "ativo" : ""} onClick={() => periodo(ini)}>{rot}</button>);
              })()}
            </div>
          </div>
          <Estado carregando={saidas.carregando} erro={saidas.erro}>
            {saidas.dados && (() => {
              const sd = saidas.dados;
              const outros = Object.entries(sd.por_motivo as Record<string, number>).filter(([k]) => !k.startsWith("Cirurgia realizada"));
              const parcial = sd.por_mes.length > 0 && sd.por_mes[sd.por_mes.length - 1].mes === hojeISO().slice(0, 7);
              return saidaVista === "analise" ? (
                <>
                  <div className="grade-kpi grade-kpi-fila">
                    <Kpi tom="hero" rotulo="Saídas no período" valor={int(sd.total)} detalhe={`Encerramentos de ${data(sd.inicio)} a ${data(sd.fim)}`}
                      info="Pacientes que saíram da fila no período, por qualquer motivo, pela data da mudança de status no SMSRio."
                      extra={<>
                        <Sparkline valores={sd.por_mes.map((x: any) => x.total)} />
                        <BarraDividida classe="bd-hero" a={{ rotulo: "Cirurgias", valor: sd.cirurgias_realizadas }} b={{ rotulo: "Outros", valor: sd.outros_encerramentos }} />
                      </>} />
                    <Kpi tom="ok" rotulo="Cirurgias realizadas" valor={int(sd.cirurgias_realizadas)} detalhe={`${pct(sd.total ? (100 * sd.cirurgias_realizadas) / sd.total : null)} das saídas`}
                      info="Saídas com status de cirurgia realizada, no serviço ou em outra unidade." />
                    <Kpi tom="alerta" rotulo="Outros encerramentos" valor={int(sd.outros_encerramentos)}
                      detalhe={outros.length ? outros.map(([k, v]) => `${int(v)} ${k.toLowerCase()}`).join(" · ") : "Nenhum"}
                      info="Saídas sem cirurgia: óbito, fora do perfil, desistência e outros motivos informados no SMSRio." />
                    <Kpi rotulo="Tempo médio até a cirurgia" valor={<>{int(sd.tempo_medio_ate_cirurgia_dias)} <small>dias</small></>}
                      detalhe={`Mediana de ${int(sd.tempo_mediano_ate_cirurgia_dias)} dias · casos operados`}
                      info="Dias entre a entrada na fila e a cirurgia, só para quem foi operado no período. A mediana é menos afetada por casos muito antigos." />
                  </div>
                  <div className="grade-2">
                    <Card titulo="Evolução das saídas" subtitulo={`Encerramentos por mês${parcial ? " · * mês em andamento" : ""}`} ampliavel
                      info="Saídas da fila por mês da data de saída, separadas entre cirurgias realizadas e outros encerramentos.">
                      {(g) => <GraficoBarras altura={g ? 460 : 280} dados={sd.por_mes} x="mes" rotuloX={mes} empilhado rotulos parcialUltimo={parcial}
                        daraTitulo="Evolução das saídas da fila cirúrgica"
                        series={[{ chave: "cirurgias", nome: "Cirurgias realizadas" }, { chave: "outros", nome: "Outros encerramentos", cor: "#C79A4B" }]} />}
                    </Card>
                    <Card titulo="Motivos de saída" subtitulo="Quantidade e participação" ampliavel
                      info="Motivo do encerramento informado no SMSRio. 'Cirurgia realizada (outro)' é cirurgia feita em outra unidade.">
                      {() => <Barras classe="barras-medias motivos" itens={objParaLista(sd.por_motivo).map((x) => ({
                        rotulo: x.nome, valor: x.valor, tom: x.nome.startsWith("Cirurgia") ? "ok" : x.nome === "Óbito" ? "perigo" : "alerta",
                        extra: <small className="muted"> ({pct((100 * x.valor) / (sd.total || 1))})</small>,
                      }))} />}
                    </Card>
                    <Card titulo="Saídas por especialidade" subtitulo="Volume no período · cirurgias ao lado · clique para filtrar" ampliavel
                      info="Saídas da fila por especialidade no período, e quantas delas foram cirurgias realizadas.">
                      {() => <Barras classe="barras-medias" itens={sd.por_especialidade.map((e: any) => ({
                        rotulo: e.especialidade, valor: e.saidas, extra: <small className="muted"> · {int(e.cirurgias)} cir.</small>,
                        onClick: () => muda("especialidade", [e.especialidade]),
                      }))} />}
                    </Card>
                    <Card titulo="Tempo até a cirurgia por especialidade" subtitulo="Média em dias · casos operados no período" ampliavel
                      info="Média de dias entre a entrada na fila e a cirurgia, por especialidade. Ao lado, a mediana e quantos foram operados.">
                      {() => <Barras classe="barras-medias barras-valor-largo tom-azul" itens={sd.por_especialidade.filter((e: any) => e.media_dias !== null)
                        .sort((x: any, y: any) => y.media_dias - x.media_dias).map((e: any) => ({
                          rotulo: e.especialidade, valor: e.media_dias, sufixo: " d",
                          extra: <small className="muted"> · med. {int(e.mediana_dias)} · {int(e.cirurgias)} op.</small>,
                        }))} />}
                    </Card>
                  </div>
                </>
              ) : (
                <Card titulo="Listagem de saídas" subtitulo={`${int(sd.total)} pacientes saíram da fila de ${data(sd.inicio)} a ${data(sd.fim)} · clique na linha para abrir a ficha`}
                  acoes={<button onClick={exportarSaidas}>Exportar CSV</button>}>
                  <div className="tabela-rolagem">
                    <table className="tabela lista-fila lista-fila-compacta">
                      <thead><tr>
                        <th>Paciente</th><th>Sexo</th>
                        <Th campo="especialidade" ordem={saidaOrdem} onClick={ordenarSaidas}>Especialidade</Th>
                        <th>Procedimento</th>
                        <Th campo="entrada" ordem={saidaOrdem} onClick={ordenarSaidas}>Entrada</Th>
                        <Th campo="saida" ordem={saidaOrdem} onClick={ordenarSaidas}>Saída</Th>
                        <Th campo="espera" ordem={saidaOrdem} onClick={ordenarSaidas} info="Dias entre a entrada na fila e a saída.">Espera</Th>
                        <Th campo="motivo" ordem={saidaOrdem} onClick={ordenarSaidas}>Motivo</Th>
                      </tr></thead>
                      <tbody>
                        {sd.lista.itens.map((x: any) => (
                          <tr key={x.id} className="linha-paciente" onClick={() => setFichaId(x.id)} title="Abrir ficha do paciente">
                            <td><b>{x.nome}</b></td>
                            <td><span className={`etiqueta sexo-${x.sexo?.[0] ?? "x"}`}>{x.sexo?.[0] === "M" ? "H" : x.sexo?.[0] === "F" ? "M" : "—"}</span></td>
                            <td className="sem-quebra" title={x.especialidade}>{abreviaEsp(x.especialidade)}</td>
                            <td className="trunc" title={x.procedimento}>{x.procedimento}</td>
                            <td>{data(x.data_entrada)}</td><td>{data(x.data_saida)}</td>
                            <td><Chip tom={x.espera_dias > 365 ? "perigo" : x.espera_dias > 180 ? "alerta" : "neutro"}>{int(x.espera_dias)} d</Chip></td>
                            <td><Chip tom={(x.motivo ?? "").startsWith("Cirurgia") ? "ok" : x.motivo === "Óbito" ? "perigo" : "alerta"}>{(x.motivo ?? "—").replace("Cirurgia realizada", "Cirurgia")}</Chip></td>
                          </tr>
                        ))}
                        {sd.lista.itens.length === 0 && <tr><td colSpan={8} className="vazio">Nenhuma saída no período.</td></tr>}
                      </tbody>
                    </table>
                  </div>
                  <div className="rodape-lista">
                    <label className="muted">Linhas por página{" "}
                      <select value={saidaPorPagina} onChange={(e) => { setSaidaPorPagina(Number(e.target.value)); setPagina(1); }}>
                        {[25, 50, 100].map((n) => <option key={n} value={n}>{n}</option>)}
                      </select>
                    </label>
                    <Paginador {...sd.lista} onChange={setPagina} />
                  </div>
                </Card>
              );
            })()}
          </Estado>
        </>
      )}

      <FichaSapc id={sapcId} onFechar={() => setSapcId(null)} podeMarcar={podeSapc(usuario?.perfil)} onMudou={() => pacientes.recarregar()} />
      <FichaPaciente id={fichaId} onFechar={() => setFichaId(null)} podeEscrever={podeObservar(usuario?.perfil)} />
    </>
  );
}

function FichaPaciente({ id, onFechar, podeEscrever }: { id: number | null; onFechar: () => void; podeEscrever: boolean }) {
  const ficha = useApi<any>(id ? `/fila/${id}` : null);
  const [texto, setTexto] = useState("");
  const [salvando, setSalvando] = useState(false);
  const [erro, setErro] = useState<string | null>(null);
  const p = ficha.dados;

  async function salvar() {
    if (!texto.trim() || !id) return;
    setSalvando(true);
    setErro(null);
    try {
      await api(`/fila/${id}/observacoes`, { method: "POST", body: JSON.stringify({ texto }) });
      setTexto("");
      ficha.recarregar();
    } catch (e: any) {
      setErro(e.message);
    } finally {
      setSalvando(false);
    }
  }

  return (
    <Gaveta aberta={id !== null} titulo="Ficha do paciente" onFechar={onFechar}>
      <Estado carregando={ficha.carregando} erro={ficha.erro}>
        {p && (
          <>
            <div className="ficha-topo">
              <div>
                <h3>{p.nome}</h3>
                <div className="muted">{p.especialidade} · {p.procedimento}</div>
              </div>
              <Chip tom={p.situacao === "encerrado" ? "neutro" : p.situacao === "melhora_clinica" ? "alerta" : "info"}>
                {p.situacao === "encerrado" ? p.motivo_saida : p.situacao === "melhora_clinica" ? "Aguardando melhora clínica" : "Aguardando cirurgia"}
              </Chip>
            </div>
            <div className="grade-2 sem-margem">
              <Kpi tom="destaque" rotulo="Espera" valor={<>{int(p.espera_dias)} <small>dias</small></>} />
              <Kpi rotulo="Ordem na fila" valor={p.ordem_fila ?? "—"} />
            </div>
            {!p.presente_ultima_importacao && <div className="aviso">Este registro não veio na última planilha da fila.</div>}
            <h4>Solicitação</h4>
            <Detalhe itens={[
              ["Entrada na fila", data(p.data_entrada)], ["Código SIGTAP", p.cod_procedimento], ["Lateralidade", p.lateralidade],
              ["CID", `${p.cid ?? ""} ${p.cid_descricao ? "· " + p.cid_descricao : ""}`], ["Prioridade", p.prioridade],
              ["Complexidade", p.complexidade], ["Risco cirúrgico", p.risco_cirurgico], ["Judicializado", p.judicializada ? "Sim" : "Não"],
              ["Regulação", `${p.regulacao ?? "—"} ${p.codigo_regulacao ?? ""}`], ["Médico solicitante", p.medico_solicitante],
              ["Status no SMSRio", p.status], ["Data de saída", data(p.data_saida)],
            ]} />
            <h4>Identificação e contato</h4>
            <Detalhe itens={[["CNS", p.cns], ["Prontuário", p.prontuario], ["Idade", p.idade !== null ? `${p.idade} anos` : null], ["Sexo", p.sexo],
              ["Telefone", p.telefones], ["Município", p.municipio], ["Bairro", p.bairro]]} />
            {p.historico.length > 1 && (
              <>
                <h4>Histórico de status</h4>
                <ul className="linha-tempo">
                  {p.historico.map((h: any, i: number) => <li key={i}><b>{data(h.data)}</b> {h.para}</li>)}
                </ul>
              </>
            )}
            <h4>Observações</h4>
            {podeEscrever && (
              <div className="nova-obs">
                <textarea maxLength={4000} placeholder="Registrar contato, pendência, orientação…" value={texto} onChange={(e) => setTexto(e.target.value)} />
                {erro && <div className="aviso aviso-erro">{erro}</div>}
                <button className="primario" disabled={salvando || !texto.trim()} onClick={salvar}>{salvando ? "Salvando…" : "Salvar observação"}</button>
              </div>
            )}
            {p.observacoes.length === 0 && <p className="muted">Nenhuma observação neste registro.</p>}
            {[...p.observacoes].reverse().map((o: any) => (
              <div key={o.id} className="obs">
                <div>{o.texto}</div>
                <small className="muted">{o.autor} · {dataHora(o.criado_em)}</small>
              </div>
            ))}
          </>
        )}
      </Estado>
    </Gaveta>
  );
}

/** Matriz especialidade × ano de entrada, com total, % e linha de total. */
function MatrizAno({ r, onCelula }: { r: any; onCelula: (esp: string | null, ano: number | null) => void }) {
  const { anos, linhas } = r.matriz_especialidade_ano;
  const soma = (l: any) => anos.reduce((t: number, a: number) => t + (l.valores[a] ?? 0), 0);
  const maior = Math.max(1, ...linhas.flatMap((l: any) => anos.map((a: number) => l.valores[a] ?? 0)));
  const totalAno = (a: number) => linhas.reduce((t: number, l: any) => t + (l.valores[a] ?? 0), 0);
  const total = r.total || 1;
  return (
    <div className="tabela-rolagem">
      <table className="tabela matriz">
        <thead><tr><th>Especialidade</th>{anos.map((a: number) => <th key={a}>{a}</th>)}<th>Total</th><th>%</th></tr></thead>
        <tbody>
          {linhas.map((l: any) => (
            <tr key={l.especialidade}>
              <td className="celula-clicavel" onClick={() => onCelula(l.especialidade, null)}>{l.especialidade}</td>
              {anos.map((a: number) => {
                const v = l.valores[a] ?? 0;
                const alfa = v ? 0.08 + 0.72 * Math.sqrt(v / maior) : 0;
                return (
                  <td key={a} className={v ? "celula-clicavel" : "vazia"} style={v ? { background: `rgba(61,89,80,${alfa.toFixed(2)})`, color: alfa > 0.45 ? "#fff" : undefined } : undefined}
                    onClick={() => v && onCelula(l.especialidade, a)}>
                    {v ? v.toLocaleString("pt-BR") : "·"}
                  </td>
                );
              })}
              <td className="matriz-total celula-clicavel" onClick={() => onCelula(l.especialidade, null)}>{soma(l).toLocaleString("pt-BR")}</td>
              <td className="muted">{Math.round((100 * soma(l)) / total)}%</td>
            </tr>
          ))}
        </tbody>
        <tfoot>
          <tr>
            <td>Total</td>
            {anos.map((a: number) => (
              <td key={a} className={totalAno(a) ? "celula-clicavel" : undefined} title={totalAno(a) ? `Ver os pacientes que entraram em ${a}` : undefined}
                onClick={() => totalAno(a) && onCelula(null, a)}>{totalAno(a) ? totalAno(a).toLocaleString("pt-BR") : "·"}</td>
            ))}
            <td className="celula-clicavel" title="Ver todos os pacientes" onClick={() => onCelula(null, null)}>{r.total.toLocaleString("pt-BR")}</td><td>100%</td>
          </tr>
        </tfoot>
      </table>
    </div>
  );
}

const ROTULO_ORDEM: Record<string, string> = {
  entrada: "Ordenados por data de entrada, agrupados por ano", espera: "Ordenados por tempo de espera", idade: "Ordenados por idade",
  especialidade: "Ordenados por especialidade", procedimento: "Ordenados por procedimento", posicao: "Ordenados pela posição no procedimento",
};
