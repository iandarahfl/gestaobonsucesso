import { useMemo, useState } from "react";
import { objParaLista } from "../components/graficos";
import { Cabecalho } from "../components/Layout";
import { Abas, Barras, Campo, Card, Chip, Detalhe, Estado, Gaveta, Info, Kpi, Multi } from "../components/ui";
import { DaraSeriesSummary, DaraSnapshot, requestDaraAction, summarizeChartSeries, useRegisterDaraSnapshot } from "../daraContext";
import { data, dataHora, fimMesAnterior, hojeISO, inicioMesISO, inicioMesesAtras, int, num, pct } from "../fmt";
import { useApi } from "../hooks";
import { AbaBmh, AbaFilaLeitos, AbaRegistros, AbaVisao, FiltrosLeitos, faixaOcupacao } from "./LeitosAbas";

type Aba = "visao" | "mapa" | "emergencia" | "indicadores" | "fila" | "registros";

const COR_STATUS: Record<string, string> = { LIVRE: "livre", OCUPADO: "ocupado", IMPEDIDO: "impedido", RESERVADO: "reservado" };
const ROTULO_STATUS: Record<string, string> = { LIVRE: "Livre", OCUPADO: "Ocupado", IMPEDIDO: "Impedido", RESERVADO: "Reservado" };

function IconeLeito() {
  return (
    <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <path d="M3 18V7M3 14h18v4M21 14v-2a3 3 0 0 0-3-3h-7v5M7 11.5a1.5 1.5 0 1 0 0-.01" />
    </svg>
  );
}

export default function Leitos() {
  const [aba, setAba] = useState<Aba>("visao");
  const [verFiltros, setVerFiltros] = useState(false);
  const [andar, setAndar] = useState("");
  const [setor, setSetor] = useState<string[]>([]);
  const [dataCenso, setDataCenso] = useState("");
  const [inicio, setInicio] = useState(inicioMesISO());
  const [fim, setFim] = useState(hojeISO());
  const [lista, setLista] = useState("internados");
  const [predio, andarN] = andar ? andar.split("-").map(Number) : [undefined, undefined];
  const f: FiltrosLeitos = { inicio, fim, predio, andar: andarN, setor };

  const opcoes = useApi<any>("/leitos/opcoes");
  const ultimas = useApi<Record<string, any>>("/importacoes/ultimas");
  const ehMapa = aba === "mapa" || aba === "emergencia";
  const ativos = (andar ? 1 : 0) + (setor.length ? 1 : 0);
  const atalhos: [string, string, string][] = [
    ["Este mês", inicioMesISO(), hojeISO()],
    ["Mês anterior", inicioMesesAtras(2), fimMesAnterior()],
    ["3 meses", inicioMesesAtras(3), hojeISO()],
    ["Este ano", `${hojeISO().slice(0, 4)}-01-01`, hojeISO()],
  ];
  const atalhoAtivo = atalhos.findIndex(([, i, x]) => i === inicio && x === fim);
  const censo = ultimas.dados?.leitos_hospitalar;
  const esus = ultimas.dados?.internacoes;
  const irPara = (a: Aba, l?: string) => { if (l) setLista(l); setAba(a); };

  return (
    <>
      <Cabecalho titulo="Gestão de Leitos"
        sub={<>
          {censo ? <>Censo de {dataHora(censo.referencia ?? censo.concluido_em)}</> : <>Relação de leitos ainda não importada</>}
          {esus && <> · e-SUS importado em {dataHora(esus.referencia ?? esus.concluido_em)}</>}
          {!ehMapa && <> · Período de {data(inicio)} a {data(fim)}</>}
          {" · "}{ativos ? `${ativos} filtro(s) aplicado(s)` : "todos os andares"}
        </>}
        acoes={<>
          <button
            type="button"
            className="dara-atalho sem-imprimir"
            onClick={() =>
              requestDaraAction({
                question: "Resuma os indicadores atuais de Gestão de Leitos, destacando taxa de ocupação, impedimentos e pontos de atenção.",
                mode: "resumo",
                openDrawer: true,
              })
            }
          >
            Resumo Dara
          </button>
          <button onClick={() => window.print()}>Imprimir / PDF</button>
          {ativos > 0 && <button onClick={() => { setAndar(""); setSetor([]); }}>Limpar filtros</button>}
          <button className={verFiltros ? "ativo" : ""} onClick={() => setVerFiltros(!verFiltros)}>Filtros {ativos ? `(${ativos})` : ""}</button>
        </>} />
      <Abas<Aba> abas={[["visao", "Visão geral"], ["mapa", "Mapa de leitos"], ["emergencia", "Emergência"], ["indicadores", "Indicadores (BMH)"],
        ["fila", "Fila cirúrgica"], ["registros", "Registros"]]} ativa={aba} onChange={setAba} />

      {verFiltros && (
        <div className="filtros">
          {ehMapa ? (
            <Campo rotulo="Data do censo"><input type="date" value={dataCenso} onChange={(e) => setDataCenso(e.target.value)} /></Campo>
          ) : (
            <>
              <Campo rotulo="De"><input type="date" value={inicio} onChange={(e) => setInicio(e.target.value)} /></Campo>
              <Campo rotulo="Até"><input type="date" value={fim} onChange={(e) => setFim(e.target.value)} /></Campo>
              <div className="atalhos-periodo campo-atalhos">
                {atalhos.map(([rot, i, x], n) => (
                  <button key={rot} className={n === atalhoAtivo ? "ativo" : ""} onClick={() => { setInicio(i); setFim(x); }}>{rot}</button>
                ))}
              </div>
            </>
          )}
          {aba !== "emergencia" && aba !== "fila" && (
            <>
              <Campo rotulo="Andar">
                <select value={andar} onChange={(e) => setAndar(e.target.value)}>
                  <option value="">Todos os andares</option>
                  {(opcoes.dados?.andares ?? []).map((a: any) => <option key={`${a.predio}-${a.andar}`} value={`${a.predio}-${a.andar}`}>{a.rotulo}</option>)}
                </select>
              </Campo>
              <Multi rotulo="Setor / enfermaria" opcoes={opcoes.dados?.setores_hospitalar ?? []} valor={setor} onChange={setSetor} />
            </>
          )}
        </div>
      )}

      {aba === "visao" && <AbaVisao f={f} irPara={irPara} />}
      {ehMapa && <AbaMapa tipo={aba === "emergencia" ? "emergencia" : "hospitalar"} dataCenso={dataCenso} predio={predio} andar={andarN} setor={setor} />}
      {aba === "indicadores" && <AbaBmh f={f} />}
      {aba === "fila" && <AbaFilaLeitos f={f} />}
      {aba === "registros" && <AbaRegistros f={f} lista={lista} setLista={setLista} />}
    </>
  );
}

function AbaMapa({ tipo, dataCenso, predio, andar, setor }: { tipo: "hospitalar" | "emergencia"; dataCenso: string; predio?: number; andar?: number; setor: string[] }) {
  const emerg = tipo === "emergencia";
  const mapa = useApi<any>("/leitos/mapa", {
    tipo, data_censo: dataCenso || undefined, predio: emerg ? undefined : predio, andar: emerg ? undefined : andar, setor: emerg ? [] : setor,
  });
  const [status, setStatus] = useState<string[]>([]);
  const [busca, setBusca] = useState("");
  const [leitoSel, setLeitoSel] = useState<any>(null);
  const hist = useApi<any>(leitoSel ? `/leitos/leito/${leitoSel.id}` : null);
  const ind = mapa.dados?.indicadores;
  const todos: any[] = mapa.dados?.leitos ?? [];
  const contagem = useMemo(() => { const a: Record<string, number> = {}; for (const l of todos) a[l.status] = (a[l.status] ?? 0) + 1; return a; }, [todos]);
  const vis = todos.filter((l) => (!status.length || status.includes(l.status))
    && (!busca || `${l.codigo} ${l.paciente ?? ""} ${l.setor ?? ""}`.toLowerCase().includes(busca.toLowerCase())));
  const porSetor = useMemo(() => {
    const g: Record<string, any[]> = {};
    for (const l of vis) (g[`${l.enfermaria} · ${l.setor ?? ""}`] ??= []).push(l);
    return Object.entries(g);
  }, [vis]);
  const faixa = faixaOcupacao(ind?.taxa_ocupacao);
  const alternar = (s: string) => setStatus(status.includes(s) ? status.filter((x) => x !== s) : [...status, s]);

  const daraSnapshot = useMemo<DaraSnapshot | null>(() => {
    if (!ind) return null;
    const seriesSummary: DaraSeriesSummary[] = [];
    const statusLista = objParaLista(contagem).map((x) => ({
      status: ROTULO_STATUS[x.nome] ?? x.nome,
      quantidade: x.valor,
    }));
    if (statusLista.length > 0) {
      seriesSummary.push(
        summarizeChartSeries("Distribuição de leitos por status", "barras", statusLista, "status", [
          { key: "quantidade", name: emerg ? "Macas" : "Leitos" },
        ]),
      );
    }
    if (emerg && mapa.dados?.situacoes) {
      const sit = objParaLista(mapa.dados.situacoes);
      if (sit.length > 0) {
        seriesSummary.push(
          summarizeChartSeries("Situação dos pacientes na emergência", "barras", sit, "nome", [
            { key: "valor", name: "Pacientes" },
          ]),
        );
      }
    } else if (!emerg && mapa.dados?.impedimentos) {
      const imp = objParaLista(mapa.dados.impedimentos);
      if (imp.length > 0) {
        seriesSummary.push(
          summarizeChartSeries("Impedimentos por motivo", "barras", imp, "nome", [
            { key: "valor", name: "Leitos impedidos" },
          ]),
        );
      }
    }
    if (Array.isArray(mapa.dados?.por_setor) && mapa.dados.por_setor.length > 0) {
      const setoresAgg = mapa.dados.por_setor.map((s: any) => ({
        setor: `${s.enfermaria} · ${s.setor}`,
        ocupados: s.OCUPADO ?? 0,
        livres: s.LIVRE ?? 0,
        impedidos: s.IMPEDIDO ?? 0,
      }));
      seriesSummary.push(
        summarizeChartSeries("Ocupação por enfermaria", "tabela_agregada", setoresAgg, "setor", [
          { key: "ocupados", name: "Ocupados" },
          { key: "livres", name: "Livres" },
          { key: "impedidos", name: "Impedidos" },
        ]),
      );
    }
    const filters: Record<string, string | number | boolean | string[]> = { tipo };
    if (dataCenso) filters.data_censo = dataCenso;
    if (!emerg && predio !== undefined) filters.predio = predio;
    if (!emerg && andar !== undefined) filters.andar = andar;
    if (!emerg && setor.length > 0) filters.setor = setor;
    if (status.length > 0) filters.status = status;
    return {
      route: "/leitos",
      screenTitle: emerg ? "Gestão de Leitos — Emergência" : "Gestão de Leitos — Mapa de leitos",
      tab: emerg ? "emergencia" : "mapa",
      filters,
      kpis: [
        { label: emerg ? "Macas instaladas" : "Leitos instalados", value: ind.instalados ?? null },
        { label: "Operacionais", value: ind.operacionais ?? null },
        { label: "Ocupados", value: ind.ocupados ?? null, status: "info" },
        { label: "Livres", value: ind.livres ?? null, status: "ok" },
        { label: "Impedidos", value: ind.impedidos ?? null, status: ind.impedidos > 0 ? "perigo" : "ok" },
        { label: "Reservados", value: ind.reservados ?? null, status: "alerta" },
        { label: "Taxa de ocupação", value: ind.taxa_ocupacao ?? null, unit: "%", status: faixa.tom },
        { label: "Internados há mais de 30 dias", value: ind.acima_30_dias ?? null, status: ind.acima_30_dias > 0 ? "alerta" : "ok" },
        { label: "Média de dias internados", value: ind.media_dias_internados ?? null, unit: "dias" },
      ],
      seriesSummary,
      updatedAt: new Date().toISOString(),
    };
  }, [ind, contagem, emerg, mapa.dados, dataCenso, predio, andar, setor, status, tipo, faixa.tom]);

  useRegisterDaraSnapshot(daraSnapshot);

  return (
    <Estado carregando={mapa.carregando} erro={mapa.erro} vazio={mapa.dados && !mapa.dados.referencia}>
      {ind && (
        <>
          <div className="grade-kpi">
            <Kpi tom="destaque" rotulo={emerg ? "Macas" : "Leitos instalados"} valor={int(ind.instalados)} detalhe="Sem leitos virtuais" />
            <Kpi rotulo="Operacionais" valor={int(ind.operacionais)} detalhe="Instalados − impedidos" />
            <Kpi tom="info" rotulo="Ocupados" valor={int(ind.ocupados)} />
            <Kpi tom="ok" rotulo="Livres" valor={int(ind.livres)} />
            <Kpi tom="perigo" rotulo="Impedidos" valor={int(ind.impedidos)} />
            <Kpi tom="alerta" rotulo="Reservados" valor={int(ind.reservados)} />
            <Kpi tom={faixa.tom === "ok" ? "ok" : faixa.tom === "perigo" ? "perigo" : "alerta"} rotulo="Taxa de ocupação" valor={pct(ind.taxa_ocupacao)}
              detalhe={`${faixa.texto} · meta ${ind.meta_ocupacao[0]}–${ind.meta_ocupacao[1]}%`} info="Ocupados ÷ operacionais no censo escolhido." />
            <Kpi rotulo="Internados há mais de 30 dias" valor={int(ind.acima_30_dias)} detalhe={`Média de ${num(ind.media_dias_internados, 1)} dias internados`}
              info="Pacientes do censo com mais de 30 dias desde a internação. No mapa, aparecem com um ponto vermelho." />
          </div>
          <div className="grade-2">
            <Card titulo={`Mapa dos leitos · ${dataHora(mapa.dados.referencia)}`} className="largura-total"
              subtitulo={`${vis.length} de ${todos.length} ${emerg ? "macas" : "leitos"} · clique em um leito para ver os detalhes`}
              info="Cada quadrado é um leito do censo, agrupado por enfermaria. Clique nos status para filtrar e use a busca para achar um leito, paciente ou setor."
              acoes={<input className="busca-mapa" placeholder="Buscar leito, paciente ou setor…" value={busca} onChange={(e) => setBusca(e.target.value)} />}>
              <div className="filtro-status">
                {Object.keys(COR_STATUS).map((s) => (
                  <button key={s} className={`chip-status ${COR_STATUS[s]} ${status.includes(s) ? "ativo" : ""}`} onClick={() => alternar(s)}>
                    <i /> {ROTULO_STATUS[s]} <b>{int(contagem[s] ?? 0)}</b>
                  </button>
                ))}
                {Object.keys(contagem).filter((s) => !COR_STATUS[s]).map((s) => (
                  <button key={s} className={`chip-status outro ${status.includes(s) ? "ativo" : ""}`} onClick={() => alternar(s)}><i /> {s} <b>{contagem[s]}</b></button>
                ))}
                <span className="legenda-longa"><i /> Internado há mais de 30 dias</span>
                {(status.length > 0 || busca) && <button className="link" onClick={() => { setStatus([]); setBusca(""); }}>Mostrar todos</button>}
              </div>
              {porSetor.map(([nome, leitos]) => {
                const oc = leitos.filter((l) => l.status === "OCUPADO").length;
                return (
                  <div key={nome} className="setor">
                    <div className="setor-nome">{nome} <span className="muted">· {oc}/{leitos.length} ocupados</span>
                      <span className="setor-barra"><span style={{ width: `${(100 * oc) / (leitos.length || 1)}%` }} /></span></div>
                    <div className="leitos">
                      {leitos.map((l) => (
                        <button key={l.id} className={`leito ${COR_STATUS[l.status] ?? "outro"} ${l.longa_permanencia ? "longa" : ""}`}
                          title={`${l.codigo} · ${ROTULO_STATUS[l.status] ?? l.status}${l.paciente ? " · " + l.paciente : ""}${l.motivo_impedimento ? " · " + l.motivo_impedimento : ""}`}
                          onClick={() => setLeitoSel(l)}>
                          <IconeLeito /> {l.codigo}
                        </button>
                      ))}
                    </div>
                  </div>
                );
              })}
              {!porSetor.length && <p className="muted">Nenhum leito com esses critérios.</p>}
            </Card>
            {emerg ? (
              <Card titulo="Situação dos pacientes na emergência" subtitulo="Inclui quem aguarda leito de internação">
                <Barras classe="barras-medias" itens={objParaLista(mapa.dados.situacoes).map((x) => ({ rotulo: x.nome, valor: x.valor }))} />
              </Card>
            ) : (
              <Card titulo="Impedimentos por motivo" subtitulo="Leitos impedidos neste censo">
                {Object.keys(mapa.dados.impedimentos).length
                  ? <Barras classe="barras-medias motivos" itens={objParaLista(mapa.dados.impedimentos).map((x) => ({ rotulo: x.nome, valor: x.valor, tom: "perigo" }))} />
                  : <p className="muted">Nenhum leito impedido.</p>}
              </Card>
            )}
            <Card titulo="Ocupação por enfermaria" info="Ocupados ÷ (total − impedidos) de cada enfermaria do censo.">
              <div className="tabela-rolagem rolagem-curta">
                <table className="tabela">
                  <thead><tr><th>Enf.</th><th>Setor</th><th className="num">Total</th><th className="num">Ocup.</th><th className="num">Livres</th><th className="num">Imped.</th><th className="num">Reserv.</th><th className="num">Ocupação</th></tr></thead>
                  <tbody>
                    {mapa.dados.por_setor.map((s: any) => {
                      const op = s.total - (s.IMPEDIDO ?? 0);
                      return (
                        <tr key={s.enfermaria + s.setor}><td>{s.enfermaria}</td><td>{s.setor}</td><td className="num">{s.total}</td><td className="num">{s.OCUPADO ?? 0}</td>
                          <td className="num">{s.LIVRE ?? 0}</td><td className="num">{s.IMPEDIDO ?? 0}</td><td className="num">{s.RESERVADO ?? 0}</td>
                          <td className="num">{pct(op ? (100 * (s.OCUPADO ?? 0)) / op : null, 0)}</td></tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </Card>
          </div>
        </>
      )}
      <Gaveta aberta={!!leitoSel} titulo={leitoSel ? <>Leito {leitoSel.codigo} <small className="muted">· {leitoSel.setor}</small></> : ""} onFechar={() => setLeitoSel(null)}>
        {leitoSel && (
          <>
            <p><Chip tom={{ livre: "ok", impedido: "perigo", reservado: "alerta" }[COR_STATUS[leitoSel.status] as string] ?? "info"}>{ROTULO_STATUS[leitoSel.status] ?? leitoSel.status}</Chip>
              {leitoSel.longa_permanencia && <> <Chip tom="perigo">Mais de 30 dias</Chip></>}</p>
            <h3 className="gaveta-titulo">Situação do leito</h3>
            <Detalhe itens={[
              ["Enfermaria", leitoSel.enfermaria], ["Andar", leitoSel.andar !== null && leitoSel.andar !== undefined ? `Prédio ${leitoSel.predio} · ${leitoSel.andar}º andar` : null],
              ["Motivo do impedimento", leitoSel.motivo_impedimento], ["Impedido desde", leitoSel.impedido_desde && dataHora(leitoSel.impedido_desde)],
              ["Reserva para", leitoSel.reserva_paciente], ["Previsão da reserva", leitoSel.reserva_previsao && dataHora(leitoSel.reserva_previsao)],
            ].filter(([, v]) => v) as [string, any][]} />
            {leitoSel.paciente && (
              <>
                <h3 className="gaveta-titulo">Paciente no censo</h3>
                <Detalhe itens={[
                  ["Paciente", leitoSel.paciente], ["Prontuário", leitoSel.prontuario], ["Sexo", leitoSel.sexo], ["CID", leitoSel.cid],
                  ["Internado desde", dataHora(leitoSel.internado_desde)], ["Neste leito desde", dataHora(leitoSel.no_leito_desde)],
                  ["Dias internado", leitoSel.dias_internado], ["Situação", leitoSel.situacao], ["Modo ventilatório", leitoSel.modo_ventilatorio],
                ]} />
              </>
            )}
            <h3 className="gaveta-titulo">Últimas passagens neste leito <Info texto="Do histórico de movimentação do SMSRio importado (até 30 passagens)." /></h3>
            {hist.dados?.passagens?.length ? (
              <table className="tabela tabela-compacta">
                <thead><tr><th>Paciente</th><th>Entrada</th><th>Saída</th></tr></thead>
                <tbody>{hist.dados.passagens.map((p: any, i: number) => (
                  <tr key={i}><td>{p.paciente}{p.transferencia_interna && <small className="muted"> · transf.</small>}</td><td>{dataHora(p.entrada)}</td><td>{p.saida ? dataHora(p.saida) : <Chip tom="info">No leito</Chip>}</td></tr>
                ))}</tbody>
              </table>
            ) : <p className="muted">{hist.carregando ? "Carregando…" : "Sem passagens importadas para este leito."}</p>}
          </>
        )}
      </Gaveta>
    </Estado>
  );
}
