import { useMemo, useState } from "react";
import { api } from "../api";
import { GraficoBarras, GraficoLinha } from "../components/graficos";
import { BarraDividida, Barras, Card, Chip, Estado, Info, Kpi, Paginador, Sparkline, Th, baixarCsv } from "../components/ui";
import { DaraKpiItem, DaraSeriesSummary, DaraSnapshot, summarizeChartSeries, useRegisterDaraSnapshot } from "../daraContext";
import { data, dataHora, int, num, pct } from "../fmt";
import { useApi } from "../hooks";

export type FiltrosLeitos = { inicio: string; fim: string; predio?: number; andar?: number; setor: string[] };

export const ROTULO_SAIDA: Record<string, string> = {
  alta: "Alta", obito: "Óbito", transferencia: "Transferência externa", evasao: "Evasão", outros: "Outras saídas",
};

/** Classificação da taxa de ocupação em relação à meta de 80% a 85%. */
export function faixaOcupacao(t?: number | null): { texto: string; tom: "ok" | "alerta" | "perigo" | "info" } {
  if (t === null || t === undefined) return { texto: "Sem censo", tom: "info" };
  if (t > 90) return { texto: "Crítica, acima de 90%", tom: "perigo" };
  if (t > 85) return { texto: "Acima da meta", tom: "alerta" };
  if (t >= 80) return { texto: "Dentro da meta", tom: "ok" };
  if (t >= 75) return { texto: "Pouco abaixo da meta", tom: "alerta" };
  return { texto: "Abaixo da meta", tom: "alerta" };
}

function VarPP({ v, texto = "vs. período anterior" }: { v?: number | null; texto?: string }) {
  if (v === null || v === undefined) return null;
  return (
    <div className={`kpi-var ${v <= 0 ? "var-bom" : "var-ruim"}`}>
      {v > 0 ? "▲" : v < 0 ? "▼" : "■"} {Math.abs(v).toLocaleString("pt-BR")} p.p. {texto}
    </div>
  );
}

const METRICAS: [string, string][] = [
  ["taxa_ocupacao", "Taxa de ocupação (%)"], ["ocupados", "Leitos ocupados"], ["livres", "Leitos livres"],
  ["impedidos", "Leitos impedidos"], ["reservados", "Leitos reservados"], ["operacionais", "Leitos operacionais"],
];
const POR_ESP: [string, string, string][] = [
  ["internados", "Internados no fim do período", "Pacientes com internação aberta no último dia do período, pelo e-SUS."],
  ["entradas", "Entradas (internações)", "Internações iniciadas no período."],
  ["saidas", "Saídas hospitalares", "Altas, óbitos, transferências e outras saídas no período."],
  ["obitos", "Óbitos", "Saídas por óbito no período."],
  ["tmp", "Tempo médio de permanência (dias)", "Média dos dias de internação das saídas do período."],
];

export function AbaVisao({ f, irPara }: { f: FiltrosLeitos; irPara: (aba: any, lista?: string) => void }) {
  const v = useApi<any>("/leitos/visao", f);
  const [metrica, setMetrica] = useState("taxa_ocupacao");
  const [porEsp, setPorEsp] = useState("internados");
  const [todasEsp, setTodasEsp] = useState(false);
  const d = v.dados;
  const a = d?.atual;
  const serie = (k: string) => (d?.pontos ?? []).map((p: any) => p[k] ?? 0);
  const faixa = faixaOcupacao(a?.taxa_ocupacao);
  const media = (k: string) => (d?.medias?.[k] !== null && d?.medias?.[k] !== undefined ? `média de ${num(d.medias[k], 1)} no período` : "sem censo no período");
  const espItens = d?.por_especialidade?.[porEsp] ?? [];
  const metricaNome = METRICAS.find(([k]) => k === metrica)?.[1] ?? metrica;

  const daraSnapshot = useMemo<DaraSnapshot | null>(() => {
    if (!d) return null;
    const kpis: DaraKpiItem[] = [];
    if (a) {
      kpis.push(
        { label: "Taxa de ocupação (atual)", value: a.taxa_ocupacao ?? null, unit: "%", status: faixa.tom },
        { label: "Leitos instalados", value: a.instalados ?? null },
        { label: "Leitos operacionais", value: a.operacionais ?? null },
        { label: "Leitos ocupados", value: a.ocupados ?? null, status: "info" },
        { label: "Leitos livres", value: a.livres ?? null, status: "ok" },
        { label: "Leitos impedidos", value: a.impedidos ?? null, status: a.impedidos > 0 ? "perigo" : "ok" },
        { label: "Leitos reservados", value: a.reservados ?? null, status: "alerta" },
        { label: "Pacientes em leitos virtuais", value: a.virtuais_ocupados ?? null },
      );
    }
    kpis.push(
      { label: "Taxa de ocupação média do período", value: d.taxa_ocupacao ?? null, unit: "%" },
      { label: "Entradas (internações)", value: d.entradas ?? null, variation: d.variacoes?.entradas ?? null },
      { label: "Saídas hospitalares", value: d.saidas ?? null, variation: d.variacoes?.saidas ?? null },
      { label: "Tempo médio de permanência (TMP)", value: d.tmp_dias ?? null, unit: "dias", variation: d.variacoes?.tmp_dias ?? null },
      { label: "Giro de leitos", value: d.giro ?? null, variation: d.variacoes?.giro ?? null },
      {
        label: "Taxa de mortalidade",
        value: d.taxa_obito ?? null,
        unit: "%",
        variation: d.variacoes?.taxa_obito_pp != null ? `${d.variacoes.taxa_obito_pp} p.p.` : null,
        status: "perigo",
      },
      { label: "Óbitos no período", value: d.obitos ?? null },
    );
    const seriesSummary: DaraSeriesSummary[] = [];
    if (Array.isArray(d.pontos) && d.pontos.length > 0) {
      seriesSummary.push(
        summarizeChartSeries(`Evolução — ${metricaNome}`, "linha", d.pontos, "data", [
          { key: metrica, name: metricaNome },
        ]),
      );
    }
    if (Array.isArray(d.fluxo_diario) && d.fluxo_diario.length > 0) {
      seriesSummary.push(
        summarizeChartSeries("Entradas e saídas por dia", "barras", d.fluxo_diario, "data", [
          { key: "entradas", name: "Entradas" },
          { key: "saidas", name: "Saídas" },
        ]),
      );
    }
    if (Array.isArray(d.impedimentos) && d.impedimentos.length > 0) {
      seriesSummary.push(
        summarizeChartSeries("Impedimentos por motivo", "barras", d.impedimentos, "motivo", [
          { key: "media", name: "Média diária" },
          { key: "leito_dia", name: "Leito-dia" },
        ]),
      );
    }
    const filters: Record<string, string | number | boolean | string[]> = { inicio: f.inicio, fim: f.fim };
    if (f.predio !== undefined) filters.predio = f.predio;
    if (f.andar !== undefined) filters.andar = f.andar;
    if (f.setor.length > 0) filters.setor = f.setor;
    return {
      route: "/leitos",
      screenTitle: "Gestão de Leitos — Visão geral",
      tab: "visao",
      filters,
      kpis,
      seriesSummary,
      updatedAt: new Date().toISOString(),
    };
  }, [d, a, faixa.tom, metrica, metricaNome, f.inicio, f.fim, f.predio, f.andar, f.setor]);

  useRegisterDaraSnapshot(daraSnapshot);
  return (
    <Estado carregando={v.carregando} erro={v.erro} vazio={d && !a && !d.saidas && !d.entradas}>
      {d && (
        <>
          {a && (
            <div className="grade-kpi grade-kpi-fila">
              <Kpi tom="hero" rotulo="Taxa de ocupação" valor={pct(a.taxa_ocupacao)}
                detalhe={<>{faixa.texto} · meta {a.meta_ocupacao[0]}–{a.meta_ocupacao[1]}% · média do período {pct(d.taxa_ocupacao)}</>}
                info="Leitos ocupados divididos pelos leitos operacionais (instalados menos impedidos) no censo mais recente do período. A média do período usa paciente-dia ÷ leito-dia operacional de todos os censos diários."
                extra={<>
                  <Sparkline valores={serie("taxa_ocupacao")} />
                  <BarraDividida classe="bd-hero" a={{ rotulo: "Ocupados", valor: a.ocupados }} b={{ rotulo: "Livres", valor: a.livres }} />
                </>} />
              <Kpi rotulo="Leitos instalados" valor={int(a.instalados)} detalhe={media("instalados")}
                info="Leitos do censo hospitalar, sem os leitos virtuais (unidades ZZZ)." extra={<Sparkline valores={serie("instalados")} />} />
              <Kpi rotulo="Leitos operacionais" valor={int(a.operacionais)} detalhe={`${pct(a.instalados ? (100 * a.operacionais) / a.instalados : null)} dos instalados · ${media("operacionais")}`}
                info="Instalados menos impedidos. Os reservados continuam operacionais." extra={<Sparkline valores={serie("operacionais")} />} />
              <Kpi tom="info" rotulo="Leitos ocupados" valor={int(a.ocupados)} detalhe={media("ocupados")}
                info="Leitos com paciente no censo." extra={<Sparkline valores={serie("ocupados")} />}
                acao={{ texto: "Ver internados", onClick: () => irPara("registros", "internados") }} />
              <Kpi tom="ok" rotulo="Leitos livres" valor={int(a.livres)} detalhe={media("livres")}
                info="Leitos livres e disponíveis no censo." extra={<Sparkline valores={serie("livres")} />}
                acao={{ texto: "Ver no mapa", onClick: () => irPara("mapa") }} />
              <Kpi tom="perigo" rotulo="Leitos impedidos" valor={int(a.impedidos)}
                detalhe={`${pct(a.instalados ? (100 * a.impedidos) / a.instalados : null)} dos instalados · ${media("impedidos")}`}
                info="Leitos bloqueados (manutenção, isolamento, obras, falta de equipe etc.). Não entram nos operacionais."
                extra={<Sparkline valores={serie("impedidos")} />} acao={{ texto: "Ver bloqueios", onClick: () => irPara("registros", "impedidos") }} />
              <Kpi tom="alerta" rotulo="Leitos reservados" valor={int(a.reservados)} detalhe={media("reservados")}
                info="Leitos reservados para um paciente que ainda vai ocupar." extra={<Sparkline valores={serie("reservados")} />}
                acao={a.reservados ? { texto: "Ver reservas", onClick: () => irPara("registros", "reservas") } : undefined} />
              <Kpi rotulo="Pacientes em leitos virtuais" valor={int(a.virtuais_ocupados)} detalhe="Unidades ZZZ, fora da capacidade"
                info="Pacientes registrados em leitos virtuais (unidades ZZZ). Não entram em instalados, operacionais nem na taxa de ocupação." />
            </div>
          )}
          <div className="grade-kpi">
            <Kpi rotulo="Entradas" valor={int(d.entradas)} variacao={d.variacoes.entradas} detalhe="Internações no período"
              info="Internações do e-SUS iniciadas no período, sem emergência e sem leitos virtuais. A variação compara com o mesmo número de dias imediatamente antes." />
            <Kpi rotulo="Saídas hospitalares" valor={int(d.saidas)} variacao={d.variacoes.saidas} detalhe="Altas, óbitos e transferências"
              info="Saídas do e-SUS no período, sem emergência e sem leitos virtuais." acao={{ texto: "Ver saídas", onClick: () => irPara("registros", "saidas") }} />
            <Kpi rotulo="Tempo médio de permanência" valor={<>{num(d.tmp_dias, 1)} <small>dias</small></>} variacao={d.variacoes.tmp_dias} inverter
              detalhe={d.tmp_fonte === "censo" ? "Paciente-dia ÷ saídas" : "Tempo de internação das saídas (e-SUS)"}
              info="Com censo em pelo menos 90% dos dias do período, é paciente-dia ÷ saídas. Com menos censos, usa a média do tempo de internação das saídas do e-SUS." />
            <Kpi rotulo="Giro de leitos" valor={num(d.giro, 2)} variacao={d.variacoes.giro} detalhe="Saídas ÷ leitos operacionais"
              info="Quantas vezes, em média, cada leito operacional recebeu um paciente que saiu no período." />
            <Kpi tom="perigo" rotulo="Taxa de mortalidade" valor={pct(d.taxa_obito, 2)} detalhe={`${int(d.obitos)} óbito(s)`}
              info="Óbitos divididos pelas saídas hospitalares. A comparação mostra a diferença em pontos percentuais."
              extra={<VarPP v={d.variacoes.taxa_obito_pp} />} />
          </div>
          {d.dias_com_censo < d.dias_periodo && (
            <div className="aviso">
              Há censo importado em <b>{d.dias_com_censo} de {d.dias_periodo} dias</b> do período. Ocupação, paciente-dia e giro usam só os dias com censo.
              Importe a relação de leitos todos os dias, no mesmo horário, para a série ficar completa.
            </div>
          )}
          <div className="grade-2">
            <Card titulo="Evolução" subtitulo={`${d.pontos.length} censo(s) diário(s) no período`} className="largura-total" ampliavel
              info="Um ponto por dia com censo importado. Escolha o indicador no seletor."
              acoes={<select value={metrica} onChange={(e) => setMetrica(e.target.value)}>{METRICAS.map(([k, r]) => <option key={k} value={k}>{r}</option>)}</select>}>
              {(g) => d.pontos.length ? (
                <GraficoLinha altura={g ? 440 : 260} dados={d.pontos} x="data" rotuloX={(x) => data(x).slice(0, 5)} rotulos={d.pontos.length <= 31}
                  daraTitulo={`Evolução de leitos — ${metricaNome}`}
                  dominioY={metrica === "taxa_ocupacao" ? [(m: number) => Math.max(0, Math.floor((Math.min(m, 80) - 5) / 5) * 5), (m: number) => Math.min(100, Math.ceil((Math.max(m, 85) + 3) / 5) * 5)] : ["auto", "auto"]}
                  faixaY={metrica === "taxa_ocupacao" ? { de: 80, ate: 85, rotulo: "Meta 80–85%" } : undefined}
                  series={[{ chave: metrica, nome: metricaNome }]} />
              ) : <p className="muted">Sem censos diários no período.</p>}
            </Card>
            {d.fluxo_diario.length > 0 && (
              <Card titulo="Entradas e saídas por dia" subtitulo="Internações e saídas hospitalares do e-SUS" ampliavel
                info="Internações iniciadas e saídas (altas, óbitos, transferências e outras) em cada dia do período.">
                {(g) => <GraficoBarras altura={g ? 440 : 260} dados={d.fluxo_diario} x="data" rotuloX={(x) => data(x).slice(0, 5)} rotulos={g}
                  daraTitulo="Entradas e saídas de leitos por dia"
                  series={[{ chave: "entradas", nome: "Entradas" }, { chave: "saidas", nome: "Saídas", cor: "#C79A4B" }]} />}
              </Card>
            )}
            <Card titulo="Saídas por tipo" subtitulo="Quantidade e participação" ampliavel info="Tipo de alta do e-SUS, agrupado.">
              {() => Object.keys(d.saidas_por_tipo).length ? (
                <Barras classe="barras-medias" itens={Object.entries(d.saidas_por_tipo).map(([k, n]: any) => ({
                  rotulo: ROTULO_SAIDA[k] ?? k, valor: n, tom: k === "obito" ? "perigo" : k === "transferencia" ? "azul" : undefined,
                  extra: <small className="muted"> ({pct((100 * n) / (d.saidas || 1))})</small>,
                }))} />
              ) : <p className="muted">Sem saídas no período.</p>}
            </Card>
            <Card titulo="Indicador por especialidade" ampliavel info={POR_ESP.find(([k]) => k === porEsp)![2]}
              subtitulo={<select value={porEsp} onChange={(e) => setPorEsp(e.target.value)}>{POR_ESP.map(([k, r]) => <option key={k} value={k}>{r}</option>)}</select>}
              acoes={espItens.length > 10 && <button className="link" onClick={() => setTodasEsp(!todasEsp)}>{todasEsp ? "Menos linhas" : "Mais linhas"}</button>}>
              {(g) => espItens.length ? (
                <Barras classe="barras-medias" itens={(todasEsp || g ? espItens : espItens.slice(0, 10)).map((e: any) => ({
                  rotulo: e.especialidade, valor: e.valor, sufixo: porEsp === "tmp" ? " d" : undefined,
                  extra: porEsp !== "tmp" ? <small className="muted"> ({pct((100 * e.valor) / (espItens.reduce((s: number, x: any) => s + x.valor, 0) || 1))})</small> : undefined,
                }))} />
              ) : <p className="muted">Sem registros do e-SUS no período.</p>}
            </Card>
            <Card titulo="Impedimentos por motivo" subtitulo={`Média de leitos impedidos por dia · ${d.impedimentos_fonte === "historico" ? "pelo histórico de impedimentos" : "pelos censos do período"}`} ampliavel
              info="Para cada motivo, a soma dos leitos impedidos em todos os censos do período dividida pelo número de censos. Sem censo no período, usa o histórico de impedimentos do SMSRio.">
              {() => d.impedimentos.length ? (
                <Barras classe="barras-medias motivos" itens={d.impedimentos.map((x: any) => ({
                  rotulo: x.motivo, valor: x.media, tom: "perigo", extra: <small className="muted"> · {int(x.leito_dia)} leito-dia</small>,
                }))} />
              ) : <p className="muted">Nenhum leito impedido no período.</p>}
            </Card>
          </div>
        </>
      )}
    </Estado>
  );
}

const ROTULO_BMH: Record<string, [string, string]> = {
  entradas: ["Entradas (internações)", "Internações iniciadas no dia"],
  altas: ["Altas", "Saídas por alta"],
  altas_outros: ["Altas (outras)", "Evasão, a pedido e outros tipos"],
  obitos: ["Óbitos", "Saídas por óbito"],
  transferencias: ["Transferências externas", "Saídas por transferência para outra unidade"],
  pacientes_dia: ["Pacientes-dia", "Leitos ocupados no censo"],
  leito_dia_operacional: ["Leito-dia operacional", "Instalados − impedidos"],
  leito_dia_instalado: ["Leito-dia instalado", "Leitos instalados no censo"],
  impedidos: ["Leito-dia impedido", "Leitos impedidos no censo"],
  censos: ["Censos importados", "Dias com relação de leitos"],
};

const TOM_CONC: Record<string, string> = { Confere: "ok", "Motivo diferente": "alerta" };

function Conciliacao({ fim }: { fim: string }) {
  const c = useApi<any>("/leitos/conciliacao", { fim });
  const [todos, setTodos] = useState(false);
  const d = c.dados;
  if (!d) return null;
  if (!d.historico) {
    return <div className="aviso">Importe o <b>histórico de impedimentos</b> do SMSRio para conferir os bloqueios do censo com as datas de início e liberação.</div>;
  }
  const itens = todos ? d.itens : d.itens.filter((x: any) => x.situacao !== "Confere");
  return (
    <Card titulo="Conciliação dos impedimentos" subtitulo={`Censo de ${dataHora(d.referencia)} × histórico de impedimentos do SMSRio`}
      info="Compara os leitos impedidos do último censo com os bloqueios abertos no histórico de impedimentos. Bloqueio aberto com o leito livre ou ocupado indica liberação que não foi registrada no SMSRio; leito impedido sem registro indica bloqueio lançado só no censo."
      acoes={<button className="link" onClick={() => setTodos(!todos)}>{todos ? "Só divergências" : "Mostrar todos"}</button>}>
      <div className="filtro-status">
        {Object.entries(d.resumo).map(([k, v]: any) => <span key={k} className="chip-status"><Chip tom={TOM_CONC[k] ?? "perigo"}>{int(v)}</Chip> {k}</span>)}
      </div>
      {itens.length ? (
        <div className="tabela-rolagem rolagem-curta">
          <table className="tabela">
            <thead><tr><th>Leito</th><th>Setor</th><th>Status no censo</th><th>Motivo no censo</th><th>Motivo no histórico</th><th>Bloqueado desde</th><th>Situação</th></tr></thead>
            <tbody>{itens.map((x: any) => (
              <tr key={x.leito + x.situacao}><td><b>{x.leito}</b></td><td>{x.setor}</td><td>{x.status_censo}</td><td>{x.motivo_censo ?? "—"}</td>
                <td>{x.motivo_historico ?? "—"}</td><td>{data(x.inicio)}</td><td><Chip tom={TOM_CONC[x.situacao] ?? "perigo"}>{x.situacao}</Chip></td></tr>
            ))}</tbody>
          </table>
        </div>
      ) : <p className="muted">Todos os bloqueios do censo conferem com o histórico.</p>}
    </Card>
  );
}

export function AbaBmh({ f }: { f: FiltrosLeitos }) {
  const b = useApi<any>("/leitos/bmh", f);
  const d = b.dados;
  const col = (c: string) => (d?.mensal ? `${c.slice(5)}/${c.slice(2, 4)}` : `${c.slice(8)}/${c.slice(5, 7)}`);
  const fmtValor = (i: any) => i.valor === null || i.valor === undefined ? "—"
    : i.unidade === "%" ? pct(i.valor, 2) : i.unidade === "dias" ? `${num(i.valor, 2)} dias` : num(i.valor, Number.isInteger(i.valor) ? 0 : 2);

  const daraSnapshot = useMemo<DaraSnapshot | null>(() => {
    if (!d) return null;
    const filters: Record<string, string | number | boolean | string[]> = { inicio: f.inicio, fim: f.fim };
    if (f.predio !== undefined) filters.predio = f.predio;
    if (f.andar !== undefined) filters.andar = f.andar;
    if (f.setor.length > 0) filters.setor = f.setor;
    const kpis: DaraKpiItem[] = [
      { label: "Dias com censo no período", value: `${d.dias_com_censo} / ${d.dias_periodo}` },
      ...(d.indicadores ?? []).map((i: any) => ({
        label: String(i.indicador),
        value: i.valor ?? null,
        unit: i.unidade || undefined,
      })),
    ];
    const linhasTotais = (d.linhas ?? []).map((l: any) => ({
      linha: ROTULO_BMH[l.chave]?.[0] ?? l.chave,
      total: l.total,
    }));
    const seriesSummary: DaraSeriesSummary[] = linhasTotais.length > 0
      ? [summarizeChartSeries("Quadro BMH — Totais do período", "tabela_agregada", linhasTotais, "linha", [{ key: "total", name: "Total" }])]
      : [];
    return {
      route: "/leitos",
      screenTitle: "Gestão de Leitos — Indicadores (BMH)",
      tab: "indicadores",
      filters,
      kpis,
      seriesSummary,
      updatedAt: new Date().toISOString(),
    };
  }, [d, f.inicio, f.fim, f.predio, f.andar, f.setor]);

  useRegisterDaraSnapshot(daraSnapshot);
  return (
    <Estado carregando={b.carregando} erro={b.erro}>
      {d && (
        <>
          <Conciliacao fim={f.fim} />
          <Card titulo="Quadro BMH" subtitulo={`Boletim de Movimentação Hospitalar · ${d.mensal ? "por mês" : "por dia"} · ${d.dias_com_censo} censo(s) em ${d.dias_periodo} dia(s)`}
            info="Movimentação do período no formato do BMH. Entradas e saídas vêm do e-SUS Report; pacientes-dia e leito-dia vêm dos censos diários da relação de leitos. Períodos acima de 31 dias são agrupados por mês."
            acoes={<button className="sem-imprimir" onClick={() => baixarCsv("quadro-bmh.csv", d.linhas.map((l: any) => ({ linha: ROTULO_BMH[l.chave][0], ...Object.fromEntries(d.colunas.map((c: string) => [col(c), l.valores[c]])), total: l.total })))}>Exportar CSV</button>}>
            <div className="tabela-rolagem">
              <table className="tabela tabela-bmh">
                <thead><tr><th className="col-fixa">{d.mensal ? "Mês" : "Dia"}</th>{d.colunas.map((c: string) => <th key={c} className="num">{col(c)}</th>)}<th className="num total">Total</th></tr></thead>
                <tbody>
                  {d.linhas.map((l: any) => (
                    <tr key={l.chave} className={l.chave === "pacientes_dia" ? "linha-forte" : ""}>
                      <td className="col-fixa">{ROTULO_BMH[l.chave][0]}<Info texto={ROTULO_BMH[l.chave][1]} /></td>
                      {d.colunas.map((c: string) => <td key={c} className="num">{int(l.valores[c])}</td>)}
                      <td className="num total"><b>{int(l.total)}</b></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Card>
          <Card titulo="Indicadores e memória de cálculo" subtitulo="Cada indicador com numerador, denominador e fórmula, para auditoria"
            info="Os mesmos filtros de período, andar e setor da tela. Leitos virtuais e emergência ficam fora.">
            <div className="tabela-rolagem">
              <table className="tabela">
                <thead><tr><th>Indicador</th><th className="num">Valor</th><th>Numerador</th><th>Denominador</th><th>Fórmula</th></tr></thead>
                <tbody>
                  {d.indicadores.map((i: any) => (
                    <tr key={i.indicador}><td><b>{i.indicador}</b></td><td className="num"><b>{fmtValor(i)}</b></td>
                      <td>{i.numerador ?? "—"}</td><td>{i.denominador ?? "—"}</td><td><code className="formula">{i.formula}</code></td></tr>
                  ))}
                </tbody>
              </table>
            </div>
            <p className="nota">
              <b>Critérios:</b> pacientes-dia é a soma dos leitos ocupados nos censos diários (um por dia, o primeiro importado).
              Leitos operacionais = instalados menos impedidos; reservados continuam operacionais. Entradas e saídas vêm do relatório de
              internação do e-SUS; leitos virtuais (unidades ZZZ) e a emergência não entram. Transferências aqui são as externas; as
              mudanças de leito dentro do hospital estão em Registros, "Movimentações internas".
            </p>
          </Card>
        </>
      )}
    </Estado>
  );
}

export function AbaFilaLeitos({ f }: { f: FiltrosLeitos }) {
  const r = useApi<any>("/leitos/fila", { inicio: f.inicio, fim: f.fim });
  const d = r.dados;

  const daraSnapshot = useMemo<DaraSnapshot | null>(() => {
    if (!d) return null;
    const seriesSummary: DaraSeriesSummary[] = [];
    if (Array.isArray(d.por_ano) && d.por_ano.length > 0) {
      seriesSummary.push(
        summarizeChartSeries("Internações vindas da fila por ano de entrada", "barras", d.por_ano, "ano", [
          { key: "valor", name: "Internações" },
        ]),
      );
    }
    if (Array.isArray(d.procedimentos) && d.procedimentos.length > 0) {
      seriesSummary.push(
        summarizeChartSeries("Procedimentos da fila internados", "barras", d.procedimentos, "procedimento", [
          { key: "valor", name: "Internações" },
        ]),
      );
    }
    return {
      route: "/leitos",
      screenTitle: "Gestão de Leitos — Fila Cirúrgica",
      tab: "fila",
      filters: { inicio: f.inicio, fim: f.fim },
      kpis: [
        { label: "Internações no período", value: d.internacoes ?? null },
        { label: "Vindas da fila cirúrgica", value: d.com_vinculo ?? null },
        { label: "Percentual vindas da fila", value: d.percentual ?? null, unit: "%" },
        { label: "Mediana de espera na fila", value: d.mediana_espera_dias ?? null, unit: "dias" },
        { label: "Esperaram mais de 1 ano", value: d.acima_1_ano ?? null, status: d.acima_1_ano > 0 ? "alerta" : "ok" },
      ],
      seriesSummary,
      updatedAt: new Date().toISOString(),
    };
  }, [d, f.inicio, f.fim]);

  useRegisterDaraSnapshot(daraSnapshot);
  return (
    <Estado carregando={r.carregando} erro={r.erro}>
      {d && (
        <>
          <div className="grade-kpi">
            <Kpi tom="destaque" rotulo="Internações no período" valor={int(d.internacoes)} info="Internações do e-SUS iniciadas no período, sem emergência e sem leitos virtuais." />
            <Kpi rotulo="Vindas da fila cirúrgica" valor={int(d.com_vinculo)} detalhe={`${pct(d.percentual)} das internações`}
              info="Internações de pacientes que tinham entrada na Fila Cirúrgica antes da data da internação. O vínculo é feito pelo prontuário." />
            <Kpi rotulo="Mediana de espera na fila" valor={<>{int(d.mediana_espera_dias)} <small>dias</small></>} detalhe="Da entrada na fila até a internação"
              info="Metade dos pacientes vindos da fila esperou até este número de dias entre a entrada na fila e a internação." />
            <Kpi tom="alerta" rotulo="Esperaram mais de 1 ano" valor={int(d.acima_1_ano)} detalhe="Entre os vindos da fila" />
          </div>
          {d.com_vinculo === 0 ? (
            <div className="aviso">Nenhuma internação do período foi ligada à Fila Cirúrgica. O vínculo usa o prontuário, que precisa estar preenchido no e-SUS e na fila.</div>
          ) : (
            <div className="grade-2">
              <Card titulo="Internações por ano de entrada na fila" subtitulo="Especialidade da fila × ano em que o paciente entrou" className="largura-total"
                info="Cada internação aparece uma vez, ligada à entrada mais recente do paciente na fila antes da internação.">
                <div className="tabela-rolagem">
                  <table className="tabela matriz">
                    <thead><tr><th>Especialidade</th>{d.anos.map((a: number) => <th key={a} className="num">{a}</th>)}<th className="num">Total</th><th className="num">%</th></tr></thead>
                    <tbody>
                      {d.matriz.map((l: any) => (
                        <tr key={l.especialidade}><td>{l.especialidade}</td>
                          {d.anos.map((a: number) => <td key={a} className={`num ${l.valores[a] ? "" : "muted"}`}>{l.valores[a] || "·"}</td>)}
                          <td className="num"><b>{int(l.total)}</b></td><td className="num muted">{pct((100 * l.total) / (d.com_vinculo || 1))}</td></tr>
                      ))}
                      <tr className="linha-total"><td>Total</td>{d.por_ano.map((x: any) => <td key={x.ano} className="num">{int(x.valor)}</td>)}
                        <td className="num">{int(d.com_vinculo)}</td><td className="num">100%</td></tr>
                    </tbody>
                  </table>
                </div>
              </Card>
              <Card titulo="Procedimentos da fila" subtitulo="Procedimento que o paciente aguardava">
                <Barras classe="barras-medias" itens={d.procedimentos.map((p: any) => ({ rotulo: p.procedimento, valor: p.valor }))} />
              </Card>
              <Card titulo="Por ano de entrada na fila">
                <Barras classe="barras-medias tom-azul" itens={d.por_ano.map((x: any) => ({ rotulo: String(x.ano), valor: x.valor,
                  extra: <small className="muted"> ({pct((100 * x.valor) / (d.com_vinculo || 1))})</small> }))} />
              </Card>
            </div>
          )}
        </>
      )}
    </Estado>
  );
}

const TOM_STATUS: Record<string, string> = {
  OCUPADO: "info", LIVRE: "ok", IMPEDIDO: "perigo", RESERVADO: "alerta", LIBERADO: "ok",
};

function celula(c: any, v: any) {
  if (v === null || v === undefined || v === "") return <span className="muted">—</span>;
  switch (c.tipo) {
    case "data": return data(v);
    case "datahora": return dataHora(v);
    case "numero": return num(v, Number.isInteger(v) ? 0 : 1);
    case "pct": return pct(v);
    case "simnao": return v ? <Chip tom="info">Sim</Chip> : "Não";
    case "status": return <Chip tom={TOM_STATUS[String(v).toUpperCase()] ?? (/[óo]bito/i.test(v) ? "perigo" : "neutro")}>{v}</Chip>;
    default: return c.chave === "paciente" ? <b>{v}</b> : String(v);
  }
}

export function AbaRegistros({ f, lista, setLista }: { f: FiltrosLeitos; lista: string; setLista: (l: string) => void }) {
  const [ordem, setOrdem] = useState<{ campo: string; desc: boolean } | null>(null);
  const [pagina, setPagina] = useState(1);
  const [porPagina, setPorPagina] = useState(25);
  const listas = useApi<any[]>("/leitos/listas");
  const params = { ...f, lista, pagina, por_pagina: porPagina, ordenar: ordem?.campo, desc: ordem?.desc };
  const r = useApi<any>("/leitos/registros", params);
  const d = r.dados;
  const ord = { campo: d?.ordenado_por ?? "", desc: d?.desc ?? false };
  const clicar = (c: string) => { setOrdem({ campo: c, desc: ord.campo === c ? !ord.desc : false }); setPagina(1); };
  const exportar = async () => {
    const tudo = await api<any>("/leitos/registros", { params: { ...params, pagina: 1, por_pagina: 10000 } });
    baixarCsv(`leitos-${lista}.csv`, tudo.itens.map((l: any) => Object.fromEntries(tudo.colunas.map((c: any) => [c.rotulo, l[c.chave]]))));
  };
  const doCenso = ["internados", "status", "reservas"].includes(lista);
  return (
    <Card titulo="Tabela detalhada"
      subtitulo={d ? <>{int(d.total)} registro(s) · {doCenso ? (d.referencia ? `censo de ${dataHora(d.referencia)}` : "sem censo no período") : `de ${data(f.inicio)} a ${data(f.fim)}`}</> : " "}
      info="Escolha a lista no seletor. As listas do censo mostram o último censo até o fim do período; as demais mostram todo o período. Clique no cabeçalho para ordenar."
      acoes={<>
        <select value={lista} onChange={(e) => { setLista(e.target.value); setOrdem(null); setPagina(1); }}>
          {(listas.dados ?? []).map((l) => <option key={l.valor} value={l.valor}>{l.rotulo}</option>)}
        </select>
        <button onClick={exportar} disabled={!d?.total}>Exportar CSV</button>
      </>}>
      <Estado carregando={r.carregando} erro={r.erro}>
        {d && (
          d.total === 0 ? <p className="muted">Nenhum registro para esta lista no período e filtros escolhidos.</p> : (
            <>
              <div className="tabela-rolagem">
                <table className="tabela lista-fila">
                  <thead><tr>{d.colunas.map((c: any) => <Th key={c.chave} campo={c.chave} ordem={ord} onClick={clicar}>{c.rotulo}</Th>)}</tr></thead>
                  <tbody>
                    {d.itens.map((l: any, i: number) => (
                      <tr key={i} className={l.virtual ? "linha-suave" : ""}>
                        {d.colunas.map((c: any) => <td key={c.chave} className={["numero", "pct"].includes(c.tipo) ? "num" : ""}>{celula(c, l[c.chave])}</td>)}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <div className="rodape-lista">
                <label>Linhas por página <select value={porPagina} onChange={(e) => { setPorPagina(Number(e.target.value)); setPagina(1); }}>
                  {[25, 50, 100].map((n) => <option key={n}>{n}</option>)}</select></label>
                <Paginador pagina={d.pagina} paginas={d.paginas} total={d.total} onChange={setPagina} />
              </div>
            </>
          )
        )}
      </Estado>
    </Card>
  );
}

