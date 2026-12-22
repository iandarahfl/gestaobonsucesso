import { Fragment, useState } from "react";
import { api, podeObservar } from "../api";
import { useAuth } from "../auth";
import { GraficoBarras, GraficoLinha, GraficoRosca, objParaLista } from "../components/graficos";
import { Cabecalho } from "../components/Layout";
import { Abas, BarraDividida, Barras, Campo, Card, Chip, Detalhe, Estado, FaixasEspera, Gaveta, Info, Kpi, Multi, Paginador, Sparkline, baixarCsv } from "../components/ui";
import { data, dataHora, diasAtrasISO, hojeISO, int, mes, pct } from "../fmt";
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

const tomPrioridade = (p?: string) => (p === "VERMELHO" ? "perigo" : p === "AMARELO" ? "alerta" : p === "VERDE" ? "ok" : "neutro");

export default function Fila() {
  const { usuario } = useAuth();
  const [aba, setAba] = useState<Aba>("geral");
  const [f, setF] = useState(FILTROS_VAZIOS);
  const [verFiltros, setVerFiltros] = useState(false);
  const [pagina, setPagina] = useState(1);
  const [saidaIni, setSaidaIni] = useState(diasAtrasISO(180));
  const [saidaFim, setSaidaFim] = useState(hojeISO());
  const [fichaId, setFichaId] = useState<number | null>(null);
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
  const saidas = useApi<any>(aba === "saidas" ? "/fila/saidas" : null, { ...params, inicio: saidaIni, fim: saidaFim, pagina });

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

  async function exportar() {
    const lote = { ...params, por_pagina: 10000, ordenar: ordem.campo, desc: ordem.desc };
    const d = await api<any>("/fila/pacientes", { params: { ...lote, pagina: 1 } });
    let itens = d.itens;
    for (let p = 2; p <= d.paginas; p++) itens = itens.concat((await api<any>("/fila/pacientes", { params: { ...lote, pagina: p } })).itens);
    baixarCsv(`fila-cirurgica-${f.recorte}.csv`, itens);
  }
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
                <Kpi tom="hero" rotulo="Pacientes em fila" valor={int(r.total)} detalhe="Solicitações em fila no recorte"
                  info="Solicitações com status de espera (aguardando cirurgia ou melhora clínica) na data do recorte, com os filtros aplicados."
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
                  {(g) => <GraficoLinha altura={g ? 460 : 260} dados={r.evolucao.slice(-meses)} x="mes" rotuloX={mes} rotulos parcialUltimo series={[{ chave: "total", nome: "Em fila" }]} />}
                </Card>
                <Card titulo="Fluxo da fila" subtitulo="Entradas e saídas (encerramentos) por mês · * mês em andamento" ampliavel
                  info="Entradas: solicitações pela data de entrada. Saídas: encerramentos (cirurgia realizada, óbito, sem indicação etc.) pela data da mudança de status.">
                  {(g) => <GraficoBarras altura={g ? 460 : 260} dados={r.fluxo.slice(-meses)} x="mes" rotuloX={mes} rotulos parcialUltimo series={[{ chave: "entradas", nome: "Entradas" }, { chave: "saidas", nome: "Saídas", cor: "#C79A4B" }]} />}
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
                  {(g) => <GraficoRosca dados={objParaLista(r.prioridade)} altura={g ? 420 : 240} />}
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
                {() => <MatrizAno r={r} onCelula={(esp, ano) => verCasos({ especialidade: [esp], ano_entrada: ano ? [String(ano)] : [] })} />}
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
                  <table className="tabela lista-fila">
                    <thead><tr>
                      <Th campo="posicao" ordem={ordem} onClick={ordenarPor} info="Posição do paciente na fila do procedimento no SMSRio. Pacientes de procedimentos diferentes podem ter a mesma posição.">Posição</Th>
                      <th>Paciente</th><th>CNS</th>
                      <Th campo="idade" ordem={ordem} onClick={ordenarPor}>Idade</Th><th>Sexo</th>
                      <Th campo="procedimento" ordem={ordem} onClick={ordenarPor}>Procedimento</Th>
                      <Th campo="especialidade" ordem={ordem} onClick={ordenarPor}>Especialidade</Th>
                      <Th campo="entrada" ordem={ordem} onClick={ordenarPor}>Entrada</Th>
                      <Th campo="espera" ordem={ordem} onClick={ordenarPor}>Espera</Th>
                      <th>CID</th><th>Prioridade</th><th>Status</th><th className="col-obs">Obs.</th>
                    </tr></thead>
                    <tbody>
                      {pacientes.dados.itens.map((p: any, i: number, lista: any[]) => {
                        const ano = Number(String(p.data_entrada).slice(0, 4));
                        const novoBloco = ordem.campo === "entrada" && (i === 0 || Number(String(lista[i - 1].data_entrada).slice(0, 4)) !== ano);
                        const n = pacientes.dados.por_ano[String(ano)] ?? 0;
                        return (
                          <Fragment key={p.id}>
                            {novoBloco && <tr className="bloco-ano"><td colSpan={13}><b>{ano}</b> {int(n)} paciente{n === 1 ? "" : "s"} no bloco</td></tr>}
                            <tr className={`linha-paciente ${ano <= pacientes.dados.ano_antigo ? "antiga" : ""} ${p.judicializada ? "judicial" : ""}`} onClick={() => setFichaId(p.id)} title="Abrir ficha do paciente">
                              <td className="num">{p.ordem ?? "—"}</td>
                              <td><b>{p.nome}</b>{p.judicializada && <Chip tom="perigo">Judicial</Chip>}</td>
                              <td className="mono">{p.cns ?? "—"}</td>
                              <td><span className="etiqueta">{p.idade ?? "—"} anos</span></td>
                              <td><span className={`etiqueta sexo-${p.sexo?.[0] ?? "x"}`}>{p.sexo?.[0] === "M" ? "H" : p.sexo?.[0] === "F" ? "M" : "—"}</span></td>
                              <td className="trunc" title={p.procedimento}>{p.procedimento}</td>
                              <td className="sem-quebra" title={p.especialidade}>{abreviaEsp(p.especialidade)}</td>
                              <td>{data(p.data_entrada)}</td>
                              <td><Chip tom={p.espera_dias > 365 ? "perigo" : p.espera_dias > 180 ? "alerta" : "neutro"}>{int(p.espera_dias)} d</Chip></td>
                              <td>{p.cid}</td>
                              <td><Chip tom={tomPrioridade(p.prioridade)}>{p.prioridade ?? "—"}</Chip></td>
                              <td className="sem-quebra">{p.situacao === "melhora_clinica" ? "Melhora clínica" : "Aguardando cirurgia"}</td>
                              <td className="col-obs"><span className={`icone-obs ${p.observacoes ? "tem" : ""}`} title={p.observacoes ? `${p.observacoes} observação(ões)` : "Sem observações · abrir ficha"}>
                                <svg viewBox="0 0 20 20" width="15" height="15" aria-hidden="true"><path d="M4 4h12a1 1 0 0 1 1 1v8a1 1 0 0 1-1 1H9l-4 3v-3H4a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1z" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinejoin="round" /></svg>
                                {p.observacoes > 0 && <b>{p.observacoes}</b>}
                              </span></td>
                            </tr>
                          </Fragment>
                        );
                      })}
                      {pacientes.dados.itens.length === 0 && <tr><td colSpan={13} className="vazio">Nenhum paciente com estes filtros.</td></tr>}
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
          <div className="filtros filtros-inline">
            <Campo rotulo="Saídas de"><input type="date" value={saidaIni} onChange={(e) => setSaidaIni(e.target.value)} /></Campo>
            <Campo rotulo="até"><input type="date" value={saidaFim} onChange={(e) => setSaidaFim(e.target.value)} /></Campo>
          </div>
          <Estado carregando={saidas.carregando} erro={saidas.erro}>
            {saidas.dados && (
              <>
                <div className="grade-kpi">
                  <Kpi tom="destaque" rotulo="Saídas no período" valor={int(saidas.dados.total)} />
                  <Kpi tom="ok" rotulo="Cirurgias realizadas" valor={int(saidas.dados.cirurgias_realizadas)} />
                  <Kpi rotulo="Outros encerramentos" valor={int(saidas.dados.outros_encerramentos)} />
                  <Kpi rotulo="Tempo médio até a cirurgia" valor={<>{int(saidas.dados.tempo_medio_ate_cirurgia_dias)} <small>dias</small></>} />
                </div>
                <div className="grade-2">
                  <Card titulo="Saídas por mês"><GraficoBarras dados={saidas.dados.por_mes} x="mes" rotuloX={mes} series={[{ chave: "total", nome: "Saídas" }]} /></Card>
                  <Card titulo="Motivos de saída"><Barras itens={objParaLista(saidas.dados.por_motivo).map((x) => ({ rotulo: x.nome, valor: x.valor }))} /></Card>
                </div>
                <Card titulo="Pacientes que saíram da fila">
                  <div className="tabela-rolagem">
                    <table className="tabela clicavel">
                      <thead><tr><th>Paciente</th><th>Sexo</th><th>Especialidade</th><th>Procedimento</th><th>Entrada</th><th>Saída</th><th>Motivo</th></tr></thead>
                      <tbody>
                        {saidas.dados.lista.itens.map((s: any) => (
                          <tr key={s.id} onClick={() => setFichaId(s.id)}>
                            <td><b>{s.nome}</b></td><td>{s.sexo?.[0]}</td><td>{s.especialidade}</td>
                            <td className="trunc" title={s.procedimento}>{s.procedimento}</td>
                            <td>{data(s.data_entrada)}</td><td>{data(s.data_saida)}</td><td>{s.motivo}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                  <Paginador {...saidas.dados.lista} onChange={setPagina} />
                </Card>
              </>
            )}
          </Estado>
        </>
      )}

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
function MatrizAno({ r, onCelula }: { r: any; onCelula: (esp: string, ano: number | null) => void }) {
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
              <td className="matriz-total">{soma(l).toLocaleString("pt-BR")}</td>
              <td className="muted">{Math.round((100 * soma(l)) / total)}%</td>
            </tr>
          ))}
        </tbody>
        <tfoot>
          <tr><td>Total</td>{anos.map((a: number) => <td key={a}>{totalAno(a) ? totalAno(a).toLocaleString("pt-BR") : "·"}</td>)}<td>{r.total.toLocaleString("pt-BR")}</td><td>100%</td></tr>
        </tfoot>
      </table>
    </div>
  );
}

const ROTULO_ORDEM: Record<string, string> = {
  entrada: "Ordenados por data de entrada, agrupados por ano", espera: "Ordenados por tempo de espera", idade: "Ordenados por idade",
  especialidade: "Ordenados por especialidade", procedimento: "Ordenados por procedimento", posicao: "Ordenados pela posição no procedimento",
};

const abreviaEsp = (e: string) => (e ?? "").replace(/^CIRURGIA (DE |DA |DO )?/, "CIR. ");

/** Cabeçalho de coluna que ordena a lista ao clicar. */
function Th({ campo, ordem, onClick, info, children }: { campo: string; ordem: { campo: string; desc: boolean }; onClick: (c: string) => void; info?: string; children: React.ReactNode }) {
  const ativa = ordem.campo === campo;
  return (
    <th className={`ordenavel ${ativa ? "ativa" : ""}`} onClick={() => onClick(campo)} aria-sort={ativa ? (ordem.desc ? "descending" : "ascending") : "none"}>
      {children}{info && <Info texto={info} />}<span className="seta">{ativa ? (ordem.desc ? "▼" : "▲") : "↕"}</span>
    </th>
  );
}
