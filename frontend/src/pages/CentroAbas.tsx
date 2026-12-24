/** Abas analíticas do Centro Cirúrgico: Realizadas, Suspensas, Salas e agenda, Indicadores e Executiva. */
import { useMemo, useState } from "react";
import { GraficoBarras, GraficoLinha, objParaLista } from "../components/graficos";
import { BarraDividida, Barras, Campo, Card, Estado, Kpi, Sparkline } from "../components/ui";
import { DaraFilterValue, DaraSeriesSummary, DaraSnapshot, summarizeChartSeries, useRegisterDaraSnapshot } from "../daraContext";
import { data, dataHora, horas, int, mes, pct } from "../fmt";
import { useApi } from "../hooks";

function filtrosSegurosCentro(f: any): Record<string, DaraFilterValue> {
  const out: Record<string, DaraFilterValue> = {};
  if (f?.inicio) out.inicio = f.inicio;
  if (f?.fim) out.fim = f.fim;
  for (const k of ["especialidade", "sala", "status", "tipo", "complexidade"] as const) {
    if (Array.isArray(f?.[k]) && f[k].length > 0) out[k] = f[k];
  }
  return out;
}

const hora = (v?: string | null) => (v ? dataHora(v).slice(11, 16) : "—");
const minTxt = (v?: number | null) => (v === null || v === undefined ? "—" : `${int(v)} min`);
const pctDe = (v: number, total: number) => <small className="muted"> ({pct(total ? (100 * v) / total : null)})</small>;

// ------------------------------------------------------------------ Realizadas

export function AbaRealizadas({ f, muda }: { f: any; muda: (k: any, v: any) => void }) {
  const r = useApi<any>("/centro/realizadas", f);
  const [todos, setTodos] = useState(false);

  const daraSnapshot = useMemo<DaraSnapshot | null>(() => {
    const d = r.dados;
    if (!d) return null;
    const seriesSummary: DaraSeriesSummary[] = [];
    if (Array.isArray(d.procedimentos) && d.procedimentos.length > 0) {
      seriesSummary.push(
        summarizeChartSeries("Produção por procedimento", "barras", d.procedimentos, "procedimento", [
          { key: "total", name: "Realizadas" },
        ]),
      );
    }
    const porteLista = objParaLista(d.por_porte);
    if (porteLista.length > 0) {
      seriesSummary.push(
        summarizeChartSeries("Distribuição por porte", "barras", porteLista, "nome", [
          { key: "valor", name: "Realizadas" },
        ]),
      );
    }
    return {
      route: "/centro-cirurgico",
      screenTitle: "Centro Cirúrgico — Realizadas",
      tab: "realizadas",
      filters: filtrosSegurosCentro(f),
      kpis: [
        { label: "Cirurgias realizadas", value: d.realizadas ?? null, status: "ok" },
        { label: "Eletivas realizadas", value: d.eletivas ?? null },
        { label: "Emergências realizadas", value: d.emergencias ?? null, status: "alerta" },
        { label: "Tempo médio em sala", value: d.duracao_media_min ?? null, unit: "min" },
        { label: "Mediana de espera na fila", value: d.mediana_espera_fila_dias ?? null, unit: "dias" },
        { label: "Realizadas ligadas à fila", value: d.com_vinculo_fila ?? null },
      ],
      seriesSummary,
      updatedAt: new Date().toISOString(),
    };
  }, [r.dados, f]);

  useRegisterDaraSnapshot(daraSnapshot);
  return (
    <Estado carregando={r.carregando} erro={r.erro}>
      {r.dados && (() => {
        const d = r.dados;
        return (
          <>
            <div className="grade-kpi">
              <Kpi tom="hero" rotulo="Realizadas" valor={int(d.realizadas)} detalhe="Todos os tipos"
                info="Cirurgias com status Realizada no período e com os filtros aplicados."
                extra={<BarraDividida classe="bd-hero" a={{ rotulo: "Eletivas", valor: d.eletivas }} b={{ rotulo: "Emergência", valor: d.emergencias }} />} />
              <Kpi rotulo="Eletivas" valor={int(d.eletivas)} detalhe={`${pct(d.realizadas ? (100 * d.eletivas) / d.realizadas : null)} das realizadas`}
                info="Realizadas que não são de emergência." />
              <Kpi tom="alerta" rotulo="Emergências" valor={int(d.emergencias)} detalhe={`${pct(d.realizadas ? (100 * d.emergencias) / d.realizadas : null)} das realizadas`}
                info="Realizadas registradas como emergência no SMSRio." />
              <Kpi rotulo="Tempo médio em sala" valor={horas(d.duracao_media_min)} detalhe={`${int(d.com_duracao)} com duração válida`}
                info="Média do tempo entre a entrada e a saída da sala, sem o preparo. Só entram registros com os dois horários." />
              <Kpi rotulo="Mediana de espera na fila" valor={<>{int(d.mediana_espera_fila_dias)} <small>dias</small></>}
                detalhe={`${int(d.com_vinculo_fila)} de ${int(d.realizadas)} ligadas à fila`}
                info="Dias entre a entrada na fila cirúrgica e a cirurgia, ligando pelo CNS do paciente. Só para quem foi encontrado na fila importada." />
            </div>
            <div className="grade-2">
              <Card titulo="Produção por procedimento" subtitulo="Realizadas e participação · clique para buscar" ampliavel
                info="Cirurgias realizadas por procedimento principal."
                acoes={d.procedimentos.length > 12 && <button className="link" onClick={() => setTodos(!todos)}>{todos ? "Menos linhas" : "Mais linhas"}</button>}>
                {(g) => <Barras classe="barras-largas" itens={(todos || g ? d.procedimentos : d.procedimentos.slice(0, 12)).map((p: any) => ({
                  rotulo: p.procedimento, valor: p.total, extra: pctDe(p.total, d.realizadas), onClick: () => muda("busca", p.procedimento),
                }))} />}
              </Card>
              <Card titulo="Distribuição por porte" subtitulo="Duração em sala, sem o preparo" ampliavel
                info="Porte pelo tempo entre a entrada e a saída da sala: até 2h, 2h a 4h, 4h a 6h e acima de 6h.">
                {() => <Barras classe="barras-medias tom-azul" itens={objParaLista(d.por_porte).map((x) => ({ rotulo: x.nome, valor: x.valor, extra: pctDe(x.valor, d.com_duracao) }))} />}
              </Card>
              <Card titulo="Ano de entrada na fila" subtitulo="Realizadas por especialidade e ano em que o paciente entrou na fila" className="largura-total" ampliavel
                info="Liga cada cirurgia à fila cirúrgica pelo CNS. 'Sem vínculo' são cirurgias de pacientes não encontrados na fila importada (emergências, por exemplo).">
                {() => {
                  const { anos, linhas } = d.matriz_ano_fila;
                  const maior = Math.max(1, ...linhas.flatMap((l: any) => anos.map((a: number) => l.valores[a] ?? 0)));
                  return (
                    <div className="tabela-rolagem">
                      <table className="tabela matriz">
                        <thead><tr><th>Especialidade</th>{anos.map((a: number) => <th key={a}>{a}</th>)}<th>Sem vínculo</th><th>Total</th></tr></thead>
                        <tbody>
                          {linhas.map((l: any) => (
                            <tr key={l.especialidade}>
                              <td>{l.especialidade}</td>
                              {anos.map((a: number) => {
                                const v = l.valores[a] ?? 0;
                                const alfa = v ? 0.08 + 0.72 * Math.sqrt(v / maior) : 0;
                                return <td key={a} className={v ? "" : "vazia"} style={v ? { background: `rgba(61,89,80,${alfa.toFixed(2)})`, color: alfa > 0.45 ? "#fff" : undefined } : undefined}>{v || "·"}</td>;
                              })}
                              <td className="muted">{l.valores.sem || "·"}</td>
                              <td className="matriz-total">{int(l.total)}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  );
                }}
              </Card>
              <Card titulo="Produção por especialidade e procedimento" subtitulo="Quantidade realizada e tempo médio em sala" className="largura-total" ampliavel>
                {(g) => (
                  <div className={`tabela-rolagem ${g ? "" : "rolagem-curta"}`}>
                    <table className="tabela">
                      <thead><tr><th>Especialidade</th><th>Procedimento</th><th className="num">Realizadas</th><th className="num">Tempo médio</th></tr></thead>
                      <tbody>
                        {d.especialidade_procedimento.map((x: any) => (
                          <tr key={x.especialidade + x.procedimento}><td className="sem-quebra">{x.especialidade}</td><td>{x.procedimento}</td>
                            <td className="num">{int(x.realizadas)}</td><td className="num">{horas(x.duracao_media_min)}</td></tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </Card>
            </div>
          </>
        );
      })()}
    </Estado>
  );
}

// ------------------------------------------------------------------ Suspensas

export function AbaSuspensas({ f, muda }: { f: any; muda: (k: any, v: any) => void }) {
  const r = useApi<any>("/centro/suspensas", f);
  const [todos, setTodos] = useState(false);

  const daraSnapshot = useMemo<DaraSnapshot | null>(() => {
    const d = r.dados;
    if (!d) return null;
    const seriesSummary: DaraSeriesSummary[] = [];
    if (Array.isArray(d.por_dia) && d.por_dia.length > 0) {
      seriesSummary.push(
        summarizeChartSeries("Evolução das suspensões por dia", "barras", d.por_dia, "data", [
          { key: "suspensas", name: "Suspensas" },
        ]),
      );
    }
    const motivosLista = objParaLista(d.motivos);
    if (motivosLista.length > 0) {
      seriesSummary.push(
        summarizeChartSeries("Principais motivos de suspensão", "barras", motivosLista, "nome", [
          { key: "valor", name: "Suspensas" },
        ]),
      );
    }
    if (Array.isArray(d.taxa_por_especialidade) && d.taxa_por_especialidade.length > 0) {
      seriesSummary.push(
        summarizeChartSeries("Taxa de suspensão por especialidade", "barras", d.taxa_por_especialidade, "especialidade", [
          { key: "taxa", name: "Taxa (%)" },
        ]),
      );
    }
    return {
      route: "/centro-cirurgico",
      screenTitle: "Centro Cirúrgico — Suspensas",
      tab: "suspensas",
      filters: filtrosSegurosCentro(f),
      kpis: [
        { label: "Cirurgias suspensas", value: d.suspensas ?? null, status: d.suspensas > 0 ? "perigo" : "ok" },
        { label: "Cirurgias programadas", value: d.programadas ?? null },
        { label: "Taxa de suspensão", value: d.taxa_suspensao ?? null, unit: "%", status: "perigo" },
        { label: "Principal motivo de suspensão", value: d.principal_motivo ? `${d.principal_motivo.motivo} (${d.principal_motivo.total})` : null },
        { label: "Maior taxa por especialidade", value: d.maior_taxa ? `${d.maior_taxa.especialidade} (${d.maior_taxa.taxa}%)` : null, status: "alerta" },
      ],
      seriesSummary,
      updatedAt: new Date().toISOString(),
    };
  }, [r.dados, f]);

  useRegisterDaraSnapshot(daraSnapshot);
  return (
    <Estado carregando={r.carregando} erro={r.erro}>
      {r.dados && (() => {
        const d = r.dados;
        return (
          <>
            <div className="grade-kpi">
              <Kpi tom="hero" rotulo="Suspensas" valor={int(d.suspensas)} detalhe="Exclui cancelamentos de stand by"
                info="Eletivas canceladas no dia, exceto as marcadas como stand by."
                extra={<Sparkline valores={d.por_dia.map((x: any) => x.suspensas)} />} />
              <Kpi tom="perigo" rotulo="Taxa de suspensão" valor={pct(d.taxa_suspensao)} detalhe={`${int(d.suspensas)} de ${int(d.programadas)} programadas`}
                info="Suspensas divididas pelas programadas no período." />
              <Kpi tom="alerta" rotulo="Principal motivo" valor={int(d.principal_motivo?.total)} detalhe={d.principal_motivo?.motivo ?? "—"}
                info="Motivo de suspensão mais frequente no período." />
              <Kpi tom="alerta" rotulo="Maior taxa por especialidade" valor={pct(d.maior_taxa?.taxa)}
                detalhe={d.maior_taxa ? `${d.maior_taxa.especialidade} · ${d.maior_taxa.suspensas}/${d.maior_taxa.programadas}` : "—"}
                info="Especialidade com a maior proporção de suspensas sobre programadas." />
            </div>
            <div className="grade-2">
              <Card titulo="Evolução das suspensões" subtitulo="Suspensas por dia" ampliavel info="Quantidade de suspensões em cada dia do período.">
                {(g) => <GraficoBarras altura={g ? 460 : 260} dados={d.por_dia} x="data" rotuloX={(v) => data(v).slice(0, 5)} rotulos={d.por_dia.length <= 31 || g}
                  daraTitulo="Evolução das suspensões por dia"
                  series={[{ chave: "suspensas", nome: "Suspensas", cor: "#B0453A" }]} />}
              </Card>
              <Card titulo="Principais motivos" subtitulo="Quantidade e participação" ampliavel info="Justificativa de cancelamento informada no SMSRio.">
                {() => <Barras classe="barras-medias motivos" itens={objParaLista(d.motivos).map((x) => ({ rotulo: x.nome, valor: x.valor, tom: "perigo", extra: pctDe(x.valor, d.suspensas) }))} />}
              </Card>
              <Card titulo="Taxa por especialidade" subtitulo="Suspensas ÷ programadas · clique para filtrar" ampliavel
                info="Percentual de programadas que foram suspensas em cada especialidade. Ao lado, suspensas/programadas.">
                {() => <Barras classe="barras-medias barras-valor-largo motivos" max={100} itens={d.taxa_por_especialidade.map((e: any) => ({
                  rotulo: e.especialidade, valor: e.taxa ?? 0, sufixo: "%", tom: "perigo",
                  extra: <small className="muted"> · {e.suspensas}/{e.programadas}</small>, onClick: () => muda("especialidade", [e.especialidade]),
                }))} />}
              </Card>
              <Card titulo="Procedimentos mais suspensos" subtitulo="Quantidade e participação" ampliavel
                acoes={d.procedimentos.length > 10 && <button className="link" onClick={() => setTodos(!todos)}>{todos ? "Menos linhas" : "Mais linhas"}</button>}>
                {(g) => <Barras classe="barras-largas motivos" itens={(todos || g ? d.procedimentos : d.procedimentos.slice(0, 10)).map((p: any) => ({
                  rotulo: p.procedimento, valor: p.total, tom: "perigo", extra: pctDe(p.total, d.suspensas),
                }))} />}
              </Card>
            </div>
          </>
        );
      })()}
    </Estado>
  );
}

// ------------------------------------------------------------------ Salas e agenda

export function AbaSalas({ f, muda }: { f: any; muda: (k: any, v: any) => void }) {
  const r = useApi<any>("/centro/salas", f);
  const [sala, setSala] = useState("");

  const daraSnapshot = useMemo<DaraSnapshot | null>(() => {
    const d = r.dados;
    if (!d) return null;
    const seriesSummary: DaraSeriesSummary[] = [];
    if (Array.isArray(d.por_dia) && d.por_dia.length > 0) {
      seriesSummary.push(
        summarizeChartSeries("Evolução do tempo utilizado (horas por dia)", "barras", d.por_dia, "data", [
          { key: "horas", name: "Horas utilizadas" },
        ]),
        summarizeChartSeries("Produtividade por dia (cirurgias por sala)", "barras", d.por_dia, "data", [
          { key: "produtividade", name: "Cirurgias por sala" },
        ]),
      );
    }
    if (Array.isArray(d.por_sala) && d.por_sala.length > 0) {
      seriesSummary.push(
        summarizeChartSeries("Tempo utilizado por sala (minutos)", "barras", d.por_sala, "sala", [
          { key: "minutos", name: "Minutos utilizados" },
        ]),
      );
    }
    return {
      route: "/centro-cirurgico",
      screenTitle: "Centro Cirúrgico — Salas e agenda",
      tab: "salas",
      filters: filtrosSegurosCentro(f),
      kpis: [
        { label: "Tempo disponibilizado", value: d.minutos_disponiveis ?? null, unit: "min" },
        { label: "Tempo utilizado", value: d.minutos_utilizados ?? null, unit: "min" },
        { label: "Taxa de utilização", value: d.taxa_utilizacao ?? null, unit: "%" },
        { label: "Atraso médio da 1ª eletiva", value: d.atraso_medio_min ?? null, unit: "min", status: "alerta" },
        { label: "Intervalo médio (giro de sala)", value: d.intervalo_medio_min ?? null, unit: "min" },
        { label: "Produtividade (cirurgias/sala-dia)", value: d.produtividade ?? null },
        { label: "Sessões registradas", value: d.sessoes ?? null },
      ],
      seriesSummary,
      updatedAt: new Date().toISOString(),
    };
  }, [r.dados, f]);

  useRegisterDaraSnapshot(daraSnapshot);
  return (
    <Estado carregando={r.carregando} erro={r.erro}>
      {r.dados && (() => {
        const d = r.dados;
        const salas = Object.keys(d.linha_do_tempo);
        const atual = sala && d.linha_do_tempo[sala] ? sala : salas[0];
        const sessoes = atual ? d.linha_do_tempo[atual] : [];
        const ini = 6 * 60, fim = 22 * 60; // escala de 06h às 22h
        const pos = (v: string) => { const t = new Date(v); return Math.min(100, Math.max(0, ((t.getHours() * 60 + t.getMinutes() - ini) / (fim - ini)) * 100)); };
        return (
          <>
            <div className="grade-kpi">
              <Kpi tom="hero" rotulo="Tempo disponibilizado" valor={d.minutos_disponiveis ? horas(d.minutos_disponiveis) : "—"}
                detalhe={d.minutos_disponiveis ? "Pela grade de horários" : "Depende da grade de horários das salas"}
                info="Soma do tempo de sala previsto na grade de horários. Enquanto a grade não for cadastrada, a utilização não é calculada." />
              <Kpi rotulo="Tempo utilizado" valor={horas(d.minutos_utilizados)} detalhe="Em sala + 30 min de preparo por cirurgia"
                info="Tempo entre a entrada e a saída da sala das realizadas, mais 30 minutos de preparo por cirurgia." />
              <Kpi rotulo="Utilização" valor={pct(d.taxa_utilizacao)} detalhe="Utilizado ÷ disponibilizado" info="Precisa da grade de horários das salas." />
              <Kpi tom="alerta" rotulo="Atraso médio" valor={minTxt(d.atraso_medio_min)} detalhe="Primeira eletiva vs. 07h00"
                info="Atraso da primeira cirurgia eletiva de cada sala em cada dia, em relação às 07h00. Entradas antes das 07h00 contam como zero." />
              <Kpi rotulo="Intervalo médio" valor={minTxt(d.intervalo_medio_min)} detalhe={`${int(d.intervalos_validos)} intervalos válidos`}
                info="Tempo entre a saída de um paciente e a entrada do seguinte na mesma sala e no mesmo dia (giro de sala)." />
              <Kpi rotulo="Produtividade" valor={d.produtividade === null ? "—" : d.produtividade.toLocaleString("pt-BR")} detalhe={`Cirurgias por sala-dia · ${int(d.sessoes)} sessões`}
                info="Média de cirurgias realizadas por sala em cada dia com atividade. Referência usual: 3." />
            </div>
            <div className="grade-2">
              <Card titulo="Evolução do tempo utilizado" subtitulo="Horas de sala por dia" ampliavel
                info="Soma das horas utilizadas (com preparo) em todas as salas, por dia. Vira percentual de utilização quando a grade for cadastrada.">
                {(g) => <GraficoBarras altura={g ? 460 : 260} dados={d.por_dia} x="data" rotuloX={(v) => data(v).slice(0, 5)} rotulos={d.por_dia.length <= 31 || g}
                  daraTitulo="Evolução do tempo utilizado (horas por dia)"
                  series={[{ chave: "horas", nome: "Horas utilizadas", cor: "#4F6F8F" }]} />}
              </Card>
              <Card titulo="Produtividade por dia" subtitulo="Cirurgias por sala ativa · referência 3" ampliavel
                info="Cirurgias realizadas divididas pelo número de salas com atividade no dia.">
                {(g) => <GraficoBarras altura={g ? 460 : 260} dados={d.por_dia} x="data" rotuloX={(v) => data(v).slice(0, 5)} rotulos={d.por_dia.length <= 31 || g}
                  daraTitulo="Produtividade por dia (cirurgias por sala)"
                  series={[{ chave: "produtividade", nome: "Cirurgias por sala" }]} />}
              </Card>
              <Card titulo="Composição do tempo utilizado" subtitulo="Preparo estimado, intervalos não contam" ampliavel
                info="Tempo em cirurgia (início ao fim da cirurgia), o restante do tempo em sala (anestesia, posicionamento, saída) e o preparo estimado.">
                {() => <Barras classe="barras-medias tom-azul" itens={objParaLista(d.composicao).map((x) => ({
                  rotulo: x.nome, valor: Math.round(x.valor / 60), sufixo: " h", extra: pctDe(x.valor, d.minutos_utilizados),
                }))} />}
              </Card>
              <Card titulo={d.minutos_disponiveis ? "Utilização por sala" : "Tempo utilizado por sala"} subtitulo="Horas no período · clique para filtrar" ampliavel>
                {() => <Barras classe="barras-medias tom-azul" itens={d.por_sala.map((s: any) => ({
                  rotulo: s.sala, valor: Math.round(s.minutos / 60), sufixo: " h", onClick: () => muda("sala", [s.sala]),
                }))} />}
              </Card>
              <Card titulo="Linha do tempo das salas" subtitulo="Últimas 14 sessões da sala · escala de 06h às 22h" className="largura-total"
                info="Cada bloco é uma cirurgia, da entrada à saída da sala. Os espaços entre blocos são os intervalos."
                acoes={<select value={atual ?? ""} onChange={(e) => setSala(e.target.value)} aria-label="Sala">{salas.map((s) => <option key={s}>{s}</option>)}</select>}>
                <div className="linha-tempo">
                  <div className="lt-escala">{[6, 8, 10, 12, 14, 16, 18, 20, 22].map((h) => <span key={h} style={{ left: `${((h * 60 - ini) / (fim - ini)) * 100}%` }}>{String(h).padStart(2, "0")}h</span>)}</div>
                  {sessoes.map((s: any) => (
                    <div key={s.data} className="lt-linha">
                      <span className="lt-dia">{data(s.data)}</span>
                      <div className="lt-trilho">
                        <i className="lt-ref" style={{ left: `${((7 * 60 - ini) / (fim - ini)) * 100}%` }} />
                        {s.blocos.map((b: any, i: number) => (
                          <span key={i} className={`lt-bloco ${b.tipo === "Emergência" ? "emerg" : ""}`} title={`${hora(b.inicio)}–${hora(b.fim)} · ${b.procedimento}`}
                            style={{ left: `${pos(b.inicio)}%`, width: `${Math.max(0.6, pos(b.fim) - pos(b.inicio))}%` }} />
                        ))}
                      </div>
                      <span className="lt-faixa">{hora(s.blocos[0]?.inicio)}–{hora(s.blocos[s.blocos.length - 1]?.fim)}</span>
                    </div>
                  ))}
                  {!sessoes.length && <p className="muted">Nenhuma cirurgia realizada no período.</p>}
                </div>
              </Card>
              <Card titulo="Resumo por sala e dia" subtitulo="Horários reais registrados" className="largura-total" ampliavel>
                {(g) => (
                  <div className={`tabela-rolagem ${g ? "" : "rolagem-curta"}`}>
                    <table className="tabela">
                      <thead><tr><th>Data</th><th>Sala</th><th className="num">Qtd.</th><th>1ª entrada</th><th>Última saída</th><th className="num">Atraso</th><th className="num">Intervalo médio</th><th className="num">Utilizado</th></tr></thead>
                      <tbody>
                        {d.resumo.map((x: any) => (
                          <tr key={x.data + x.sala}>
                            <td>{data(x.data)}</td><td className="sem-quebra">{x.sala}</td><td className="num">{x.quantidade}</td>
                            <td>{hora(x.primeira_entrada)}</td><td>{hora(x.ultima_saida)}</td>
                            <td className="num">{minTxt(x.atraso_min)}</td><td className="num">{horas(x.intervalo_medio_min)}</td><td className="num">{horas(x.minutos_utilizados)}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </Card>
            </div>
          </>
        );
      })()}
    </Estado>
  );
}

// ------------------------------------------------------------------ Indicadores e Executiva

const MESES_LONGOS = ["Janeiro", "Fevereiro", "Março", "Abril", "Maio", "Junho", "Julho", "Agosto", "Setembro", "Outubro", "Novembro", "Dezembro"];

function SeletorMes({ ano, mesN, onChange }: { ano: number; mesN: number; onChange: (a: number, m: number) => void }) {
  const hoje = new Date();
  const opcoes: [number, number][] = [];
  for (let i = 0; i < 24; i++) {
    const d = new Date(hoje.getFullYear(), hoje.getMonth() - i, 1);
    opcoes.push([d.getFullYear(), d.getMonth() + 1]);
  }
  return (
    <select value={`${ano}-${mesN}`} onChange={(e) => { const [a, m] = e.target.value.split("-").map(Number); onChange(a, m); }} aria-label="Mês de referência">
      {opcoes.map(([a, m]) => <option key={`${a}-${m}`} value={`${a}-${m}`}>{MESES_LONGOS[m - 1]} de {a}</option>)}
    </select>
  );
}

function useMes() {
  const hoje = new Date();
  const [ref, setRef] = useState({ ano: hoje.getFullYear(), mes: hoje.getMonth() + 1 });
  const r = useApi<any>("/centro/mensal", ref);
  return { ref, setRef, r };
}

function Delta({ atual, anterior, pp, inverter }: { atual?: number | null; anterior?: number | null; pp?: boolean; inverter?: boolean }) {
  if (atual === null || atual === undefined || anterior === null || anterior === undefined) return null;
  const v = pp ? Math.round((atual - anterior) * 10) / 10 : anterior ? Math.round((1000 * (atual - anterior)) / anterior) / 10 : null;
  if (v === null) return null;
  const bom = inverter ? v < 0 : v > 0;
  return <span className={`delta ${v === 0 ? "" : bom ? "var-bom" : "var-ruim"}`}>{v > 0 ? "▲" : v < 0 ? "▼" : "■"} {Math.abs(v).toLocaleString("pt-BR")}{pp ? " p.p." : "%"}</span>;
}

export function AbaIndicadores() {
  const { ref, setRef, r } = useMes();

  const daraSnapshot = useMemo<DaraSnapshot | null>(() => {
    const d = r.dados;
    if (!d) return null;
    const a = d.atual;
    const seriesSummary: DaraSeriesSummary[] = [];
    if (Array.isArray(d.meses) && d.meses.length > 0) {
      seriesSummary.push(
        summarizeChartSeries(`Cirurgias realizadas por mês (${d.ano})`, "barras", d.meses, "mes", [
          { key: "realizadas", name: "Realizadas" },
        ]),
      );
    }
    const motivosLista = objParaLista(a?.motivos);
    if (motivosLista.length > 0) {
      seriesSummary.push(
        summarizeChartSeries("Motivos de suspensão no mês", "barras", motivosLista, "nome", [
          { key: "valor", name: "Suspensas" },
        ]),
      );
    }
    return {
      route: "/centro-cirurgico",
      screenTitle: "Centro Cirúrgico — Indicadores mensais",
      tab: "indicadores",
      filters: { ano: ref.ano, mes: ref.mes },
      kpis: [
        { label: "Programadas no mês", value: a?.programadas ?? null },
        { label: "Realizadas no mês", value: a?.realizadas ?? null, status: "ok" },
        { label: "Eletivas realizadas", value: a?.eletivas_realizadas ?? null },
        { label: "Emergências realizadas", value: a?.emergencias_realizadas ?? null },
        { label: "Suspensas no mês", value: a?.suspensas ?? null, status: a?.suspensas > 0 ? "perigo" : "ok" },
        { label: "Taxa de suspensão", value: a?.taxa_suspensao ?? null, unit: "%" },
        { label: "Tempo de sala utilizado", value: a?.minutos_utilizados ?? null, unit: "min" },
        { label: "Duração média por cirurgia", value: a?.duracao_media_min ?? null, unit: "min" },
        { label: "Atraso médio da 1ª cirurgia", value: a?.atraso_medio_min ?? null, unit: "min" },
        { label: "Taxa de utilização", value: d.taxa_utilizacao ?? null, unit: "%" },
      ],
      seriesSummary,
      updatedAt: new Date().toISOString(),
    };
  }, [r.dados, ref.ano, ref.mes]);

  useRegisterDaraSnapshot(daraSnapshot);
  return (
    <>
      <div className="filtros filtros-inline barra-periodo sem-imprimir">
        <Campo rotulo="Mês de referência"><SeletorMes ano={ref.ano} mesN={ref.mes} onChange={(ano, mes) => setRef({ ano, mes })} /></Campo>
        <button className="primario" onClick={() => window.print()}>Gerar PDF</button>
        <span className="muted">Relatório institucional independente dos filtros. Não inclui nomes, prontuários ou CNS.</span>
      </div>
      <Estado carregando={r.carregando} erro={r.erro}>
        {r.dados && (() => {
          const d = r.dados, a = d.atual, ac = d.acumulado;
          const linhas: [string, any, any, (v: any) => string][] = [
            ["Programadas", a.programadas, ac.programadas, int], ["Realizadas", a.realizadas, ac.realizadas, int],
            ["Eletivas realizadas", a.eletivas_realizadas, ac.eletivas_realizadas, int], ["Emergências realizadas", a.emergencias_realizadas, ac.emergencias_realizadas, int],
            ["Suspensas", a.suspensas, ac.suspensas, int], ["Taxa de suspensão", a.taxa_suspensao, ac.taxa_suspensao, (v) => pct(v)],
            ["Tempo de sala utilizado", a.minutos_utilizados, ac.minutos_utilizados, horas], ["Duração média por cirurgia", a.duracao_media_min, ac.duracao_media_min, horas],
            ["Atraso médio da 1ª cirurgia", a.atraso_medio_min, ac.atraso_medio_min, minTxt], ["Taxa de utilização", d.taxa_utilizacao, null, (v) => pct(v)],
          ];
          const esp = Object.entries(a.por_especialidade as Record<string, any>).sort((x, y) => y[1].realizadas - x[1].realizadas);
          return (
            <div className="relatorio">
              <header className="relatorio-cab">
                <div><b>Hospital Geral de Bonsucesso</b><span>Centro Cirúrgico · Relatório de indicadores</span></div>
                <div className="relatorio-ref">{MESES_LONGOS[d.mes - 1]} de {d.ano}</div>
              </header>
              <section>
                <h3>1. Panorama do Centro Cirúrgico</h3>
                <div className="grade-2 relatorio-grade">
                  <div>
                    <Barras classe="barras-medias" itens={d.meses.map((x: any) => ({ rotulo: mes(x.mes), valor: x.realizadas }))} />
                    <p className="muted nota">Cirurgias realizadas por mês em {d.ano}. Meses sem registros importados não aparecem.</p>
                  </div>
                  <table className="tabela">
                    <thead><tr><th>Indicador</th><th className="num">{MESES_LONGOS[d.mes - 1]}</th><th className="num">Acumulado {d.ano}</th></tr></thead>
                    <tbody>{linhas.map(([n, v, acv, fmt]) => <tr key={n}><td>{n}</td><td className="num"><b>{fmt(v)}</b></td><td className="num">{acv === null ? "—" : fmt(acv)}</td></tr>)}</tbody>
                  </table>
                </div>
              </section>
              <section>
                <h3>2. Produção por especialidade</h3>
                <table className="tabela">
                  <thead><tr><th>Especialidade</th><th className="num">Realizadas</th><th className="num">Suspensas</th><th className="num">Taxa de suspensão</th><th className="num">Tempo médio</th></tr></thead>
                  <tbody>{esp.map(([e, v]) => (
                    <tr key={e}><td>{e}</td><td className="num">{int(v.realizadas)}</td><td className="num">{int(v.suspensas)}</td>
                      <td className="num">{pct(v.taxa_suspensao)}</td><td className="num">{horas(v.duracao_media_min)}</td></tr>
                  ))}</tbody>
                </table>
              </section>
              <section>
                <h3>3. Suspensões</h3>
                <Barras classe="barras-medias motivos" itens={objParaLista(a.motivos).map((x) => ({ rotulo: x.nome, valor: x.valor, tom: "perigo", extra: pctDe(x.valor, a.suspensas) }))} />
                {!a.suspensas && <p className="muted">Nenhuma suspensão no mês.</p>}
              </section>
              <section>
                <h3>4. Pontualidade</h3>
                <p>Atraso médio da primeira cirurgia eletiva do dia (referência 07h00): <b>{minTxt(a.atraso_medio_min)}</b>, em {int(a.primeiras_entradas)} primeiras entradas.
                  {a.maior_atraso_especialidade && <> Maior atraso acumulado: <b>{a.maior_atraso_especialidade.especialidade}</b> ({horas(a.maior_atraso_especialidade.minutos)}).</>}</p>
              </section>
            </div>
          );
        })()}
      </Estado>
    </>
  );
}

export function AbaExecutiva() {
  const { ref, setRef, r } = useMes();

  const daraSnapshot = useMemo<DaraSnapshot | null>(() => {
    const d = r.dados;
    if (!d) return null;
    const a = d.atual;
    const tot = (d.meses ?? []).reduce(
      (s: any, x: any) => ({
        realizadas: s.realizadas + x.realizadas,
        suspensas: s.suspensas + x.suspensas,
        programadas: s.programadas + x.programadas,
      }),
      { realizadas: 0, suspensas: 0, programadas: 0 },
    );
    const taxaAno = tot.programadas ? Math.round((1000 * tot.suspensas) / tot.programadas) / 10 : null;
    const seriesSummary: DaraSeriesSummary[] = [];
    if (Array.isArray(d.meses) && d.meses.length > 0) {
      seriesSummary.push(
        summarizeChartSeries(`Produção mensal do Centro Cirúrgico (${d.ano})`, "barras", d.meses, "mes", [
          { key: "realizadas", name: "Realizadas" },
          { key: "suspensas", name: "Suspensas" },
        ]),
        summarizeChartSeries(`Taxa de suspensão por mês (${d.ano})`, "linha", d.meses, "mes", [
          { key: "taxa_suspensao", name: "Suspensão (%)" },
        ]),
      );
    }
    return {
      route: "/centro-cirurgico",
      screenTitle: "Centro Cirúrgico — Visão Executiva",
      tab: "executiva",
      filters: { ano: ref.ano, mes: ref.mes },
      kpis: [
        { label: "Realizadas no ano", value: tot.realizadas, status: "ok" },
        { label: "Suspensas no ano", value: tot.suspensas, status: tot.suspensas > 0 ? "perigo" : "ok" },
        { label: "Taxa de suspensão no ano", value: taxaAno, unit: "%" },
        { label: "Realizadas no mês", value: a?.realizadas ?? null },
        { label: "Suspensas no mês", value: a?.suspensas ?? null },
        { label: "Taxa de suspensão no mês", value: a?.taxa_suspensao ?? null, unit: "%" },
        { label: "Tempo utilizado no mês", value: a?.minutos_utilizados ?? null, unit: "min" },
        { label: "Atraso médio da 1ª cirurgia", value: a?.atraso_medio_min ?? null, unit: "min" },
        { label: "Taxa de utilização", value: d.taxa_utilizacao ?? null, unit: "%" },
      ],
      seriesSummary,
      updatedAt: new Date().toISOString(),
    };
  }, [r.dados, ref.ano, ref.mes]);

  useRegisterDaraSnapshot(daraSnapshot);
  return (
    <>
      <div className="filtros filtros-inline barra-periodo sem-imprimir">
        <Campo rotulo="Mês de comparação"><SeletorMes ano={ref.ano} mesN={ref.mes} onChange={(ano, mes) => setRef({ ano, mes })} /></Campo>
        <button className="primario" onClick={() => window.print()}>Gerar PDF</button>
        <span className="muted">Visão do ano e do mês escolhido contra o mês anterior. Independente dos filtros.</span>
      </div>
      <Estado carregando={r.carregando} erro={r.erro}>
        {r.dados && (() => {
          const d = r.dados, a = d.atual, an = d.anterior;
          const nomeMes = `${MESES_LONGOS[d.mes - 1]}/${d.ano}`;
          const tot = d.meses.reduce((s: any, x: any) => ({ realizadas: s.realizadas + x.realizadas, suspensas: s.suspensas + x.suspensas, programadas: s.programadas + x.programadas }), { realizadas: 0, suspensas: 0, programadas: 0 });
          const esp = Array.from(new Set([...Object.keys(a.por_especialidade), ...Object.keys(an.por_especialidade)]))
            .map((e) => ({ e, at: a.por_especialidade[e] ?? { realizadas: 0, suspensas: 0, duracao_media_min: null }, ant: an.por_especialidade[e] ?? { realizadas: 0, suspensas: 0, duracao_media_min: null } }))
            .sort((x, y) => y.at.realizadas - x.at.realizadas);
          return (
            <>
              <Card titulo={`01 · Produção do Centro Cirúrgico · ${d.ano}`} subtitulo="Volume mensal e taxa de suspensão" info="Soma dos meses do ano com registros importados.">
                <div className="grade-kpi">
                  <Kpi tom="hero" rotulo="Realizadas no ano" valor={int(tot.realizadas)} extra={<Sparkline valores={d.meses.map((x: any) => x.realizadas)} />} />
                  <Kpi tom="perigo" rotulo="Suspensas no ano" valor={int(tot.suspensas)} />
                  <Kpi tom="alerta" rotulo="Taxa de suspensão" valor={pct(tot.programadas ? (100 * tot.suspensas) / tot.programadas : null)} />
                  <Kpi rotulo="Taxa de utilização" valor={pct(d.taxa_utilizacao)} detalhe={d.taxa_utilizacao === null ? "Depende da grade de horários" : nomeMes} />
                </div>
                <GraficoBarras dados={d.meses} x="mes" rotuloX={mes} rotulos daraTitulo={`Produção mensal do Centro Cirúrgico (${d.ano})`} series={[{ chave: "realizadas", nome: "Realizadas" }, { chave: "suspensas", nome: "Suspensas", cor: "#B0453A" }]} />
                <h4 className="sub-grafico">Taxa de suspensão por mês</h4>
                <GraficoLinha altura={200} dados={d.meses} x="mes" rotuloX={mes} rotulos daraTitulo={`Taxa de suspensão por mês (${d.ano})`} series={[{ chave: "taxa_suspensao", nome: "Suspensão (%)", cor: "#B0453A" }]} />
              </Card>
              <div className="grade-2">
                <Card titulo="02 · Tempo de sala" subtitulo={`${nomeMes} · comparação com o mês anterior`}>
                  <div className="destaque-numero"><b>{horas(a.minutos_utilizados)}</b><span>utilizadas <Delta atual={a.minutos_utilizados} anterior={an.minutos_utilizados} /> · {int(a.realizadas)} realizadas <Delta atual={a.realizadas} anterior={an.realizadas} /></span></div>
                  <p className="muted">Duração média por cirurgia: {horas(a.duracao_media_min)} <Delta atual={a.duracao_media_min} anterior={an.duracao_media_min} inverter />. A taxa de utilização aparece quando a grade de horários for cadastrada.</p>
                </Card>
                <Card titulo="03 · Suspensão" subtitulo={`${nomeMes} · comparação com o mês anterior`}>
                  <div className="destaque-numero perigo"><b>{pct(a.taxa_suspensao)}</b><span><Delta atual={a.taxa_suspensao} anterior={an.taxa_suspensao} pp inverter /> · {int(a.suspensas)} suspensas</span></div>
                  <Barras classe="barras-medias motivos" itens={objParaLista(a.motivos).slice(0, 5).map((x) => ({ rotulo: x.nome, valor: x.valor, tom: "perigo" }))} />
                </Card>
                <Card titulo="04 · Atraso médio da primeira cirurgia" subtitulo={`${nomeMes} · referência 07h00`} className="largura-total">
                  <div className="destaque-numero alerta"><b>{minTxt(a.atraso_medio_min)}</b><span><Delta atual={a.atraso_medio_min} anterior={an.atraso_medio_min} inverter /> vs. mês anterior</span></div>
                  {a.maior_atraso_especialidade && <div className="aviso aviso-alerta">Especialidade com maior atraso acumulado: <b>{a.maior_atraso_especialidade.especialidade}</b>, {horas(a.maior_atraso_especialidade.minutos)} somados em {int(a.primeiras_entradas)} primeiras entradas.</div>}
                </Card>
              </div>
              <Card titulo="05 · Desempenho por especialidade" subtitulo={`${nomeMes} vs. mês anterior`}>
                <div className="tabela-rolagem">
                  <table className="tabela">
                    <thead><tr><th>Especialidade</th><th className="num">Realizadas</th><th className="num">Suspensas</th><th className="num">Tempo médio</th></tr></thead>
                    <tbody>{esp.map(({ e, at, ant }) => (
                      <tr key={e}><td>{e}</td>
                        <td className="num"><b>{int(at.realizadas)}</b> <Delta atual={at.realizadas} anterior={ant.realizadas} /></td>
                        <td className="num"><b>{int(at.suspensas)}</b> <Delta atual={at.suspensas} anterior={ant.suspensas} inverter /></td>
                        <td className="num"><b>{horas(at.duracao_media_min)}</b> <Delta atual={at.duracao_media_min} anterior={ant.duracao_media_min} inverter /></td></tr>
                    ))}</tbody>
                  </table>
                </div>
              </Card>
            </>
          );
        })()}
      </Estado>
    </>
  );
}
