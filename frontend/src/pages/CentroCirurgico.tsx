import { useState } from "react";
import { api } from "../api";
import { GraficoBarras, objParaLista } from "../components/graficos";
import { Cabecalho } from "../components/Layout";
import { Abas, BarraDividida, Barras, Campo, Card, Chip, Estado, Kpi, Multi, Paginador, Sparkline, Th, abreviaEsp, baixarCsv } from "../components/ui";
import { data, dataHora, fimMesAnterior, hojeISO, horas, inicioMesISO, inicioMesesAtras, int, pct } from "../fmt";
import { useApi } from "../hooks";

type Aba = "producao" | "realizadas" | "suspensas" | "salas" | "registros";
type Filtros = {
  inicio: string; fim: string; especialidade: string[]; sala: string[]; status: string[]; tipo: string[]; complexidade: string[]; busca: string;
};

const tomStatus: Record<string, string> = { Realizada: "ok", Cancelada: "perigo", Atrasada: "alerta", Agendada: "info" };
const hora = (v?: string | null) => (v ? dataHora(v).slice(11) : "—");

export default function CentroCirurgico() {
  const [aba, setAba] = useState<Aba>("producao");
  const [f, setF] = useState<Filtros>({
    inicio: inicioMesISO(), fim: hojeISO(), especialidade: [], sala: [], status: [], tipo: [], complexidade: [], busca: "",
  });
  const [todasEsp, setTodasEsp] = useState(false);
  const opcoes = useApi<any>("/centro/opcoes");
  const ultimas = useApi<Record<string, any>>("/importacoes/ultimas");
  const resumo = useApi<any>(aba !== "registros" ? "/centro/resumo" : null, f);
  const muda = (k: keyof Filtros, v: any) => setF({ ...f, [k]: v });
  const o = opcoes.dados ?? {};
  const r = resumo.dados;
  const imp = ultimas.dados?.cirurgias;
  const atualizado = imp?.referencia ?? imp?.concluido_em;
  const ativos = (["especialidade", "sala", "status", "tipo", "complexidade"] as const).filter((k) => f[k].length).length + (f.busca ? 1 : 0);

  const atalhos: [string, string, string][] = [
    ["Este mês", inicioMesISO(), hojeISO()],
    ["Mês anterior", inicioMesesAtras(2), fimMesAnterior()],
    ["3 meses", inicioMesesAtras(3), hojeISO()],
    ["Este ano", `${hojeISO().slice(0, 4)}-01-01`, hojeISO()],
  ];
  const atalhoAtivo = atalhos.findIndex(([, i, fim]) => i === f.inicio && fim === f.fim);
  const serie = (k: string) => (r?.por_dia ?? []).map((d: any) => d[k]);
  const variacaoPP = r && r.taxa_suspensao !== null && r.taxa_suspensao_anterior !== null && r.taxa_suspensao_anterior !== undefined
    ? Math.round((r.taxa_suspensao - r.taxa_suspensao_anterior) * 10) / 10 : null;

  return (
    <>
      <Cabecalho titulo="Centro Cirúrgico"
        sub={<>{atualizado ? <>Atualizado em {dataHora(atualizado)} · </> : <>Relatório de salas ainda não importado · </>}Período de {data(f.inicio)} a {data(f.fim)} · {ativos ? `${ativos} filtro(s) aplicado(s)` : "todos os filtros"}</>}
        acoes={<>
          <button onClick={() => window.print()}>Imprimir / PDF</button>
          {ativos > 0 && <button onClick={() => setF({ ...f, especialidade: [], sala: [], status: [], tipo: [], complexidade: [], busca: "" })}>Limpar filtros</button>}
        </>} />
      <Abas<Aba> abas={[["producao", "Produção"], ["realizadas", "Realizadas"], ["suspensas", "Suspensas"], ["salas", "Salas e agenda"], ["registros", "Registros"]]}
        ativa={aba} onChange={setAba} />
      <div className="filtros">
        <Campo rotulo="De"><input type="date" value={f.inicio} onChange={(e) => muda("inicio", e.target.value)} /></Campo>
        <Campo rotulo="Até"><input type="date" value={f.fim} onChange={(e) => muda("fim", e.target.value)} /></Campo>
        <div className="atalhos-periodo campo-atalhos">
          {atalhos.map(([rot, ini, fim], i) => (
            <button key={rot} className={i === atalhoAtivo ? "ativo" : ""} onClick={() => setF({ ...f, inicio: ini, fim })}>{rot}</button>
          ))}
        </div>
        <Multi rotulo="Especialidade" opcoes={o.especialidade ?? []} valor={f.especialidade} onChange={(v) => muda("especialidade", v)} />
        <Multi rotulo="Sala" opcoes={o.sala ?? []} valor={f.sala} onChange={(v) => muda("sala", v)} />
        <Multi rotulo="Status" opcoes={o.status ?? []} valor={f.status} onChange={(v) => muda("status", v)} />
        <Multi rotulo="Tipo" opcoes={o.tipo ?? []} valor={f.tipo} onChange={(v) => muda("tipo", v)} />
        <Multi rotulo="Complexidade" opcoes={o.complexidade ?? []} valor={f.complexidade} onChange={(v) => muda("complexidade", v)} />
        <Campo rotulo="Paciente ou procedimento"><input value={f.busca} placeholder="Nome, prontuário, CNS…" onChange={(e) => muda("busca", e.target.value)} /></Campo>
      </div>

      {aba !== "registros" && (
        <Estado carregando={resumo.carregando} erro={resumo.erro} vazio={r && !Object.keys(r.status).length}>
          {r && (
            <>
              <div className="grade-kpi grade-kpi-fila">
                <Kpi tom="hero" rotulo="Realizadas" valor={int(r.realizadas)} variacao={r.realizadas_variacao}
                  detalhe={`${pct(r.programadas ? (100 * r.eletivas_realizadas) / r.programadas : null)} das programadas realizadas`}
                  info="Cirurgias com status Realizada no período, eletivas e de emergência. A variação compara com o mesmo número de dias imediatamente antes."
                  extra={<>
                    <Sparkline valores={serie("realizadas")} />
                    <BarraDividida classe="bd-hero" a={{ rotulo: "Eletivas", valor: r.eletivas_realizadas }} b={{ rotulo: "Emergência", valor: r.emergencias }} />
                  </>} />
                <Kpi rotulo="Programadas" valor={int(r.programadas)} variacao={r.programadas_variacao} detalhe="Eletivas no mapa do período"
                  info="Eletivas que estavam no mapa cirúrgico: realizadas, suspensas, atrasadas ou agendadas. Cancelamentos de stand by não contam."
                  extra={<Sparkline valores={serie("programadas")} />} />
                <Kpi tom="perigo" rotulo="Suspensas" valor={int(r.suspensas)} variacao={r.suspensas_variacao} inverter detalhe={`de ${int(r.programadas)} programadas`}
                  info="Eletivas canceladas no dia, exceto as marcadas como stand by."
                  acao={r.suspensas ? { texto: "Ver suspensas", onClick: () => setAba("suspensas") } : undefined}
                  extra={<Sparkline valores={serie("suspensas")} />} />
                <Kpi tom="alerta" rotulo="Taxa de suspensão" valor={pct(r.taxa_suspensao)} detalhe="Suspensas ÷ programadas"
                  info="Percentual das cirurgias programadas que foram suspensas. A comparação mostra a diferença em pontos percentuais."
                  extra={variacaoPP !== null && (
                    <div className={`kpi-var ${variacaoPP <= 0 ? "var-bom" : "var-ruim"}`}>
                      {variacaoPP > 0 ? "▲" : variacaoPP < 0 ? "▼" : "■"} {Math.abs(variacaoPP).toLocaleString("pt-BR")} p.p. vs. período anterior
                    </div>
                  )} />
                <Kpi rotulo="Tempo de sala utilizado" valor={horas(r.minutos_utilizados)} variacao={r.minutos_utilizados_variacao}
                  detalhe={`Duração média ${horas(r.duracao_media_min)} por cirurgia`}
                  info="Soma do tempo entre a entrada e a saída da sala das cirurgias realizadas, mais 30 minutos de preparo por cirurgia."
                  extra={<Sparkline valores={serie("minutos")} />} />
                <Kpi rotulo="Taxa de utilização" valor={pct(r.taxa_utilizacao)}
                  detalhe={r.minutos_disponiveis ? `${horas(r.minutos_disponiveis)} disponibilizadas` : "Depende da grade de horários das salas"}
                  info="Tempo de sala utilizado dividido pelo tempo disponibilizado na grade de horários das salas. Mostra — enquanto a grade não for cadastrada." />
              </div>
              {r.pendentes_registro > 0 && (
                <div className="aviso aviso-alerta">
                  <b>{int(r.pendentes_registro)} cirurgias "Atrasadas"</b> ainda sem registro de realização ou cancelamento no SMSRio. Elas não entram nos indicadores até serem fechadas.
                </div>
              )}
            </>
          )}
          {r && aba === "producao" && (
            <div className="grade-2">
              <Card titulo="Produção cirúrgica" subtitulo="Realizadas e suspensas por dia" className="largura-total" ampliavel
                info="Cirurgias realizadas e suspensas em cada dia do período.">
                {(g) => <GraficoBarras altura={g ? 460 : 280} dados={r.por_dia} x="data" rotuloX={(v) => data(v).slice(0, 5)} rotulos={r.por_dia.length <= 31 || g}
                  series={[{ chave: "realizadas", nome: "Realizadas" }, { chave: "suspensas", nome: "Suspensas", cor: "#B0453A" }]} />}
              </Card>
              <Card titulo="Produção por especialidade" subtitulo="Realizadas e participação · clique para filtrar" ampliavel
                info="Cirurgias realizadas por especialidade e o percentual de cada uma no total."
                acoes={r.por_especialidade.length > 10 && <button className="link" onClick={() => setTodasEsp(!todasEsp)}>{todasEsp ? "Menos linhas" : "Mais linhas"}</button>}>
                {(g) => <Barras classe="barras-medias" itens={(todasEsp || g ? r.por_especialidade : r.por_especialidade.slice(0, 10)).filter((e: any) => e.realizadas).map((e: any) => ({
                  rotulo: e.especialidade, valor: e.realizadas, extra: <small className="muted"> ({pct((100 * e.realizadas) / (r.realizadas || 1))})</small>,
                  onClick: () => muda("especialidade", [e.especialidade]),
                }))} />}
              </Card>
              <Card titulo="Distribuição por complexidade" subtitulo="Realizadas · quantidade e participação" ampliavel
                info="Complexidade do procedimento, vinda da fila cirúrgica quando há vínculo pelo CNS. Clique para filtrar.">
                {() => <Barras classe="barras-medias tom-azul" itens={objParaLista(r.por_complexidade).map((x) => ({
                  rotulo: x.nome, valor: x.valor, extra: <small className="muted"> ({pct((100 * x.valor) / (r.realizadas || 1))})</small>,
                  onClick: x.nome !== "Não informada" ? () => muda("complexidade", [x.nome]) : undefined,
                }))} />}
              </Card>
              <Card titulo="Realizadas por porte" subtitulo="Pela duração em sala" className="largura-total" ampliavel
                info="Porte calculado pelo tempo entre a entrada e a saída da sala: até 2h, 2h a 4h, 4h a 6h e acima de 6h.">
                {() => <Barras classe="barras-medias" itens={objParaLista(r.por_porte).map((x) => ({
                  rotulo: x.nome, valor: x.valor, extra: <small className="muted"> ({pct((100 * x.valor) / (r.realizadas || 1))})</small>,
                }))} />}
              </Card>
            </div>
          )}
          {r && aba === "realizadas" && <ListaCirurgias f={f} grupo="realizadas" titulo="Cirurgias realizadas" />}
          {r && aba === "suspensas" && (
            <>
              <div className="grade-2">
                <Card titulo="Motivos de suspensão" subtitulo="Quantidade e participação" ampliavel
                  info="Justificativa de cancelamento informada no SMSRio.">
                  {() => <Barras classe="barras-medias motivos" itens={objParaLista(r.motivos_suspensao).map((x) => ({
                    rotulo: x.nome, valor: x.valor, tom: "perigo", extra: <small className="muted"> ({pct((100 * x.valor) / (r.suspensas || 1))})</small>,
                  }))} />}
                </Card>
                <Card titulo="Suspensões por especialidade" subtitulo="Suspensas e taxa sobre o total da especialidade · clique para filtrar" ampliavel
                  info="Quantidade de suspensões por especialidade. Entre parênteses, suspensas ÷ (realizadas + suspensas) da especialidade.">
                  {() => <Barras classe="barras-medias motivos" itens={r.por_especialidade.filter((e: any) => e.suspensas).sort((a: any, b: any) => b.suspensas - a.suspensas)
                    .map((e: any) => ({
                      rotulo: e.especialidade, valor: e.suspensas, tom: "perigo",
                      extra: <small className="muted"> ({pct((100 * e.suspensas) / (e.suspensas + e.realizadas || 1))})</small>,
                      onClick: () => muda("especialidade", [e.especialidade]),
                    }))} />}
                </Card>
              </div>
              <ListaCirurgias f={f} grupo="suspensas" titulo="Cirurgias suspensas" />
            </>
          )}
          {r && aba === "salas" && (
            <div className="grade-2">
              {(() => {
                const temGrade = r.por_sala.some((s: any) => s.taxa_utilizacao !== null);
                return (
                  <Card titulo={temGrade ? "Utilização por sala" : "Tempo utilizado por sala"} ampliavel
                    subtitulo={temGrade ? "Percentual do tempo disponibilizado · clique para filtrar" : "Horas em sala no período · a taxa aparece quando a grade de horários for cadastrada"}
                    info="Tempo utilizado (com 30 minutos de preparo por cirurgia) dividido pelo tempo da grade de horários de cada sala. Sem a grade, mostra as horas utilizadas.">
                    {() => temGrade
                      ? <Barras classe="barras-medias barras-valor-largo tom-azul" max={Math.max(100, ...r.por_sala.map((s: any) => s.taxa_utilizacao ?? 0))}
                          itens={[...r.por_sala].sort((a: any, b: any) => (b.taxa_utilizacao ?? -1) - (a.taxa_utilizacao ?? -1)).map((s: any) => ({
                            rotulo: s.sala, valor: s.taxa_utilizacao ?? 0, sufixo: s.taxa_utilizacao === null ? "" : "%",
                            extra: <small className="muted">{s.taxa_utilizacao === null ? " sem grade" : ""} · {horas(s.minutos)}</small>,
                            onClick: () => muda("sala", [s.sala]),
                          }))} />
                      : <Barras classe="barras-medias tom-azul" itens={[...r.por_sala].sort((a: any, b: any) => b.minutos - a.minutos).map((s: any) => ({
                          rotulo: s.sala, valor: Math.round(s.minutos / 60), sufixo: " h", extra: <small className="muted"> · {int(s.realizadas)} cir.</small>,
                          onClick: () => muda("sala", [s.sala]),
                        }))} />}
                  </Card>
                );
              })()}
              <Card titulo="Pontualidade" subtitulo="Primeira cirurgia eletiva de cada sala no dia"
                info="Atraso médio entre as 07h00 e a entrada na sala da primeira cirurgia eletiva de cada sala em cada dia. Entradas antes das 07h00 contam como zero.">
                <div className="destaque-numero">
                  <b>{r.atraso_medio_primeira_min === null ? "—" : `${int(r.atraso_medio_primeira_min)} min`}</b>
                  <span>de atraso médio em relação às 07h00</span>
                </div>
              </Card>
              <Card titulo="Uso por sala" className="largura-total" ampliavel info="Produção e tempo em sala de cada sala no período.">
                {() => (
                  <div className="tabela-rolagem">
                    <table className="tabela clicavel">
                      <thead><tr><th>Sala</th><th className="num">Realizadas</th><th className="num">Suspensas</th><th className="num">Tempo em sala</th><th className="num">Média por cirurgia</th><th className="num">Utilização</th></tr></thead>
                      <tbody>
                        {r.por_sala.map((s: any) => (
                          <tr key={s.sala} onClick={() => muda("sala", [s.sala])} title="Filtrar por esta sala">
                            <td><b>{s.sala}</b></td><td className="num">{int(s.realizadas)}</td><td className="num">{int(s.suspensas)}</td><td className="num">{horas(s.minutos)}</td>
                            <td className="num">{s.realizadas ? horas(s.minutos / s.realizadas) : "—"}</td><td className="num">{pct(s.taxa_utilizacao)}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </Card>
            </div>
          )}
        </Estado>
      )}

      {aba === "registros" && <ListaCirurgias f={f} grupo="todos" titulo="Registros cirúrgicos" />}
    </>
  );
}

/** Lista paginada de cirurgias (todas, realizadas ou suspensas), com ordenação e exportação. */
function ListaCirurgias({ f, grupo, titulo }: { f: Filtros; grupo: "todos" | "realizadas" | "suspensas"; titulo: string }) {
  const [pagina, setPagina] = useState(1);
  const [porPagina, setPorPagina] = useState(25);
  const [ordem, setOrdem] = useState({ campo: "data", desc: true });
  const lista = useApi<any>("/centro/registros", { ...f, grupo, pagina, por_pagina: porPagina, ordenar: ordem.campo, desc: ordem.desc });
  const ordenar = (campo: string) => {
    setOrdem((o) => ({ campo, desc: o.campo === campo ? !o.desc : campo === "data" || campo === "duracao" }));
    setPagina(1);
  };
  async function exportar() {
    const p = { ...f, grupo, por_pagina: 10000, ordenar: ordem.campo, desc: ordem.desc };
    const d = await api<any>("/centro/registros", { params: { ...p, pagina: 1 } });
    let itens = d.itens;
    for (let n = 2; n <= d.paginas; n++) itens = itens.concat((await api<any>("/centro/registros", { params: { ...p, pagina: n } })).itens);
    baixarCsv(`centro-cirurgico-${grupo}-${f.inicio}-a-${f.fim}.csv`, itens);
  }
  const suspensas = grupo === "suspensas";
  return (
    <Card titulo={titulo} subtitulo={lista.dados ? `${int(lista.dados.total)} registros no período` : undefined} acoes={<button onClick={exportar}>Exportar CSV</button>}>
      <Estado carregando={lista.carregando} erro={lista.erro}>
        {lista.dados && (
          <>
            <div className="tabela-rolagem">
              <table className="tabela lista-fila">
                <thead><tr>
                  <Th campo="data" ordem={ordem} onClick={ordenar}>Data</Th>
                  <Th campo="sala" ordem={ordem} onClick={ordenar}>Sala</Th>
                  <Th campo="especialidade" ordem={ordem} onClick={ordenar}>Especialidade</Th>
                  <th>Paciente</th><th>Procedimento</th><th>Tipo</th>
                  {!suspensas && <><th>Entrada</th><th>Saída</th><Th campo="duracao" ordem={ordem} onClick={ordenar}>Duração</Th></>}
                  {grupo === "todos" && <Th campo="status" ordem={ordem} onClick={ordenar}>Status</Th>}
                  {grupo !== "realizadas" && <Th campo="motivo" ordem={ordem} onClick={ordenar}>Motivo</Th>}
                </tr></thead>
                <tbody>
                  {lista.dados.itens.map((c: any) => (
                    <tr key={c.id} className="linha-paciente linha-sem-ficha">
                      <td>{data(c.data)}</td><td className="sem-quebra">{c.sala}</td>
                      <td className="sem-quebra" title={c.especialidade ?? ""}>{c.especialidade ? abreviaEsp(c.especialidade) : "—"}</td>
                      <td><b>{c.paciente}</b></td>
                      <td className="trunc" title={c.procedimento}>{c.procedimento}{c.lateralidade && c.lateralidade !== "Não se aplica" ? ` (${c.lateralidade})` : ""}</td>
                      <td>{c.tipo === "Emergência" ? <Chip tom="alerta">Emergência</Chip> : c.tipo ?? "—"}</td>
                      {!suspensas && <><td>{hora(c.entrada_sala)}</td><td>{hora(c.saida_sala)}</td><td>{horas(c.duracao_min)}</td></>}
                      {grupo === "todos" && <td><Chip tom={tomStatus[c.status] ?? "neutro"}>{c.status}</Chip></td>}
                      {grupo !== "realizadas" && <td className="trunc" title={c.justificativa ?? ""}>{c.justificativa ?? ""}</td>}
                    </tr>
                  ))}
                  {lista.dados.itens.length === 0 && <tr><td colSpan={12} className="vazio">Nenhum registro com estes filtros.</td></tr>}
                </tbody>
              </table>
            </div>
            <div className="rodape-lista">
              <label className="muted">Linhas por página{" "}
                <select value={porPagina} onChange={(e) => { setPorPagina(Number(e.target.value)); setPagina(1); }}>
                  {[25, 50, 100].map((n) => <option key={n} value={n}>{n}</option>)}
                </select>
              </label>
              <Paginador {...lista.dados} onChange={setPagina} />
            </div>
          </>
        )}
      </Estado>
    </Card>
  );
}
