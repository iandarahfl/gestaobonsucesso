import { useMemo, useState } from "react";
import { GraficoLinha, GraficoRosca, objParaLista } from "../components/graficos";
import { Cabecalho } from "../components/Layout";
import { Abas, Barras, Campo, Card, Chip, Detalhe, Estado, Gaveta, Kpi, Paginador } from "../components/ui";
import { data, dataHora, diasAtrasISO, hojeISO, int, num, pct } from "../fmt";
import { useApi } from "../hooks";

type Aba = "mapa" | "emergencia" | "indicadores" | "movimentacoes";

const COR_STATUS: Record<string, string> = { LIVRE: "livre", OCUPADO: "ocupado", IMPEDIDO: "impedido", RESERVADO: "reservado" };

export default function Leitos() {
  const [aba, setAba] = useState<Aba>("mapa");
  const [andar, setAndar] = useState("");
  const [dataCenso, setDataCenso] = useState("");
  const [inicio, setInicio] = useState(diasAtrasISO(30));
  const [fim, setFim] = useState(hojeISO());
  const [emerg, setEmerg] = useState(false);
  const [pagina, setPagina] = useState(1);
  const [leitoSel, setLeitoSel] = useState<any>(null);
  const [predio, andarN] = andar ? andar.split("-").map(Number) : [undefined, undefined];

  const opcoes = useApi<any>("/leitos/opcoes");
  const mapa = useApi<any>(aba === "mapa" || aba === "emergencia" ? "/leitos/mapa" : null, {
    tipo: aba === "emergencia" ? "emergencia" : "hospitalar",
    data_censo: dataCenso || undefined,
    predio: aba === "mapa" ? predio : undefined,
    andar: aba === "mapa" ? andarN : undefined,
  });
  const serie = useApi<any>(aba === "indicadores" ? "/leitos/serie" : null, { inicio, fim, predio, andar: andarN });
  const saidas = useApi<any>(aba === "indicadores" ? "/leitos/saidas" : null, { inicio, fim, incluir_emergencia: emerg, pagina });
  const movs = useApi<any>(aba === "movimentacoes" ? "/leitos/movimentacoes" : null, { inicio, fim, pagina });

  const porSetor = useMemo(() => {
    const g: Record<string, any[]> = {};
    for (const l of mapa.dados?.leitos ?? []) (g[`${l.enfermaria} · ${l.setor ?? ""}`] ??= []).push(l);
    return Object.entries(g);
  }, [mapa.dados]);
  const ind = mapa.dados?.indicadores;

  return (
    <>
      <Cabecalho titulo="Gestão de Leitos"
        sub={mapa.dados?.referencia ? `Censo de ${dataHora(mapa.dados.referencia)}` : "Relação de leitos, movimentação e internações"}
        acoes={<button onClick={() => window.print()}>Imprimir / PDF</button>} />
      <Abas<Aba> abas={[["mapa", "Mapa de leitos"], ["emergencia", "Emergência"], ["indicadores", "Indicadores e saídas"], ["movimentacoes", "Movimentações"]]}
        ativa={aba} onChange={(a) => { setAba(a); setPagina(1); }} />

      <div className="filtros filtros-inline">
        {aba === "mapa" || aba === "indicadores" ? (
          <Campo rotulo="Andar">
            <select value={andar} onChange={(e) => setAndar(e.target.value)}>
              <option value="">Todos os andares</option>
              {(opcoes.dados?.andares ?? []).map((a: any) => <option key={`${a.predio}-${a.andar}`} value={`${a.predio}-${a.andar}`}>{a.rotulo}</option>)}
            </select>
          </Campo>
        ) : null}
        {(aba === "mapa" || aba === "emergencia") && (
          <Campo rotulo="Data do censo"><input type="date" value={dataCenso} onChange={(e) => setDataCenso(e.target.value)} /></Campo>
        )}
        {(aba === "indicadores" || aba === "movimentacoes") && (
          <>
            <Campo rotulo="De"><input type="date" value={inicio} onChange={(e) => { setInicio(e.target.value); setPagina(1); }} /></Campo>
            <Campo rotulo="Até"><input type="date" value={fim} onChange={(e) => { setFim(e.target.value); setPagina(1); }} /></Campo>
          </>
        )}
        {aba === "indicadores" && (
          <label className="caixa"><input type="checkbox" checked={emerg} onChange={(e) => setEmerg(e.target.checked)} /> Incluir emergência nas saídas</label>
        )}
      </div>

      {(aba === "mapa" || aba === "emergencia") && (
        <Estado carregando={mapa.carregando} erro={mapa.erro} vazio={mapa.dados && !mapa.dados.referencia}>
          {ind && (
            <>
              <div className="grade-kpi">
                <Kpi tom="destaque" rotulo={aba === "emergencia" ? "Macas" : "Leitos instalados"} valor={int(ind.instalados)} detalhe="Sem leitos virtuais" />
                <Kpi rotulo="Operacionais" valor={int(ind.operacionais)} detalhe="Instalados − impedidos" />
                <Kpi tom="info" rotulo="Ocupados" valor={int(ind.ocupados)} />
                <Kpi tom="ok" rotulo="Livres" valor={int(ind.livres)} />
                <Kpi tom="perigo" rotulo="Impedidos" valor={int(ind.impedidos)} />
                <Kpi tom="alerta" rotulo="Reservados" valor={int(ind.reservados)} />
                <Kpi tom={ind.taxa_ocupacao >= ind.meta_ocupacao[0] && ind.taxa_ocupacao <= ind.meta_ocupacao[1] ? "ok" : "alerta"}
                  rotulo="Taxa de ocupação" valor={pct(ind.taxa_ocupacao)} detalhe={`Meta ${ind.meta_ocupacao[0]}–${ind.meta_ocupacao[1]}% · ocupados ÷ operacionais`} />
                <Kpi rotulo="Internados há mais de 30 dias" valor={int(ind.acima_30_dias)} detalhe={`Média de ${num(ind.media_dias_internados, 1)} dias internados`} />
              </div>
              <div className="grade-2">
                <Card titulo="Mapa atual" subtitulo={<span className="legenda"><i className="livre" />Livre <i className="ocupado" />Ocupado <i className="impedido" />Impedido <i className="reservado" />Reservado</span>} className="largura-total">
                  {porSetor.map(([setor, leitos]) => (
                    <div key={setor} className="setor">
                      <div className="setor-nome">{setor} <span className="muted">· {leitos.filter((l) => l.status === "OCUPADO").length}/{leitos.length}</span></div>
                      <div className="leitos">
                        {leitos.map((l) => (
                          <button key={l.id} className={`leito ${COR_STATUS[l.status] ?? "outro"} ${l.longa_permanencia ? "longa" : ""}`}
                            title={`${l.codigo} · ${l.status}${l.paciente ? " · " + l.paciente : ""}${l.motivo_impedimento ? " · " + l.motivo_impedimento : ""}`}
                            onClick={() => setLeitoSel(l)}>
                            {l.leito}
                          </button>
                        ))}
                      </div>
                    </div>
                  ))}
                </Card>
                {aba === "mapa" ? (
                  <Card titulo="Impedimentos por motivo">
                    {Object.keys(mapa.dados.impedimentos).length ? <Barras itens={objParaLista(mapa.dados.impedimentos).map((x) => ({ rotulo: x.nome, valor: x.valor }))} /> : <p className="muted">Nenhum leito impedido.</p>}
                  </Card>
                ) : (
                  <Card titulo="Situação dos pacientes na emergência" subtitulo="Inclui quem aguarda leito de internação">
                    <Barras itens={objParaLista(mapa.dados.situacoes).map((x) => ({ rotulo: x.nome, valor: x.valor }))} />
                  </Card>
                )}
                <Card titulo="Ocupação por setor">
                  <div className="tabela-rolagem">
                    <table className="tabela">
                      <thead><tr><th>Enf.</th><th>Setor</th><th>Total</th><th>Ocup.</th><th>Livres</th><th>Imped.</th><th>Reserv.</th></tr></thead>
                      <tbody>
                        {mapa.dados.por_setor.map((s: any) => (
                          <tr key={s.enfermaria + s.setor}><td>{s.enfermaria}</td><td>{s.setor}</td><td>{s.total}</td><td>{s.OCUPADO ?? 0}</td><td>{s.LIVRE ?? 0}</td><td>{s.IMPEDIDO ?? 0}</td><td>{s.RESERVADO ?? 0}</td></tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </Card>
              </div>
            </>
          )}
        </Estado>
      )}

      {aba === "indicadores" && (
        <Estado carregando={saidas.carregando || serie.carregando} erro={saidas.erro || serie.erro}>
          {saidas.dados && serie.dados && (
            <>
              <div className="grade-kpi">
                <Kpi tom="destaque" rotulo="Ocupação média" valor={pct(serie.dados.taxa_ocupacao_media)} detalhe={`${serie.dados.pontos.length} censos diários importados`} />
                <Kpi rotulo="Leitos operacionais (média)" valor={num(serie.dados.media_operacionais, 1)} />
                <Kpi rotulo="Saídas hospitalares" valor={int(saidas.dados.saidas)} detalhe={`+${int(saidas.dados.saidas_leitos_virtuais)} em leitos virtuais`} />
                <Kpi rotulo="Tempo médio de permanência" valor={<>{num(saidas.dados.tmp_dias, 1)} <small>dias</small></>} />
                <Kpi rotulo="Giro de leitos" valor={num(saidas.dados.giro, 2)} detalhe="Saídas ÷ leitos operacionais" />
                <Kpi tom="perigo" rotulo="Taxa de óbito" valor={pct(saidas.dados.taxa_obito, 2)} detalhe={`${int(saidas.dados.obitos)} óbitos`} />
              </div>
              <div className="grade-2">
                <Card titulo="Evolução da ocupação" subtitulo="Um ponto por dia com censo importado" className="largura-total">
                  {serie.dados.pontos.length ? (
                    <GraficoLinha dados={serie.dados.pontos} x="data" rotuloX={(v) => data(v).slice(0, 5)}
                      series={[{ chave: "taxa_ocupacao", nome: "Taxa de ocupação (%)" }]} />
                  ) : <p className="muted">Importe a relação de leitos todos os dias, no mesmo horário, para formar a série.</p>}
                </Card>
                <Card titulo="Saídas por tipo"><GraficoRosca dados={objParaLista(saidas.dados.por_tipo).map((x) => ({ ...x, nome: ROTULO_SAIDA[x.nome] ?? x.nome }))} /></Card>
                <Card titulo="Saídas por especialidade">
                  <Barras itens={saidas.dados.por_especialidade.slice(0, 15).map((e: any) => ({ rotulo: e.especialidade, valor: e.saidas }))} />
                </Card>
              </div>
              <Card titulo="Saídas hospitalares" subtitulo="Fonte: relatório de internação do e-SUS Report">
                <div className="tabela-rolagem">
                  <table className="tabela">
                    <thead><tr><th>Paciente</th><th>Especialidade</th><th>Leito</th><th>Internação</th><th>Alta</th><th>Dias</th><th>Tipo de saída</th></tr></thead>
                    <tbody>
                      {saidas.dados.lista.itens.map((s: any) => (
                        <tr key={s.registro}><td><b>{s.paciente}</b>{s.virtual && <Chip>Virtual</Chip>}</td><td>{s.especialidade}</td><td>{s.leito}</td>
                          <td>{data(s.data_internacao)}</td><td>{data(s.data_alta)}</td><td>{num(s.dias, 1)}</td><td>{s.tipo_alta}</td></tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                <Paginador {...saidas.dados.lista} onChange={setPagina} />
              </Card>
            </>
          )}
        </Estado>
      )}

      {aba === "movimentacoes" && (
        <Estado carregando={movs.carregando} erro={movs.erro}>
          {movs.dados && (
            <>
              <div className="grade-kpi">
                <Kpi tom="destaque" rotulo="Entradas em leito" valor={int(movs.dados.entradas_no_periodo)} />
                <Kpi rotulo="Transferências internas" valor={int(movs.dados.transferencias_internas)} />
                <Kpi rotulo="Pacientes movimentados" valor={int(movs.dados.pacientes)} />
                <Kpi rotulo="Passagens no período" valor={int(movs.dados.passagens)} />
              </div>
              <Card titulo="Passagens por leito" subtitulo="Fonte: histórico de movimentação do SMSRio (exportação de até 7 dias)">
                <div className="tabela-rolagem">
                  <table className="tabela">
                    <thead><tr><th>Paciente</th><th>Grupo</th><th>Clínica</th><th>Leito</th><th>Entrada</th><th>Saída</th><th>Horas</th><th>Transf. interna</th></tr></thead>
                    <tbody>
                      {movs.dados.lista.itens.map((p: any, i: number) => (
                        <tr key={i}><td><b>{p.paciente}</b></td><td>{p.grupo}</td><td>{p.tipo_clinico}</td><td>{p.leito}</td>
                          <td>{dataHora(p.entrada)}</td><td>{p.saida ? dataHora(p.saida) : <Chip tom="info">No leito</Chip>}</td>
                          <td>{num(p.horas, 1)}</td><td>{p.transferencia_interna ? "Sim" : "Não"}</td></tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                <Paginador {...movs.dados.lista} onChange={setPagina} />
              </Card>
            </>
          )}
        </Estado>
      )}

      <Gaveta aberta={!!leitoSel} titulo={leitoSel ? `Leito ${leitoSel.codigo}` : ""} onFechar={() => setLeitoSel(null)}>
        {leitoSel && (
          <>
            <p><Chip tom={COR_STATUS[leitoSel.status] === "livre" ? "ok" : COR_STATUS[leitoSel.status] === "impedido" ? "perigo" : "info"}>{leitoSel.status}</Chip> {leitoSel.setor}</p>
            <Detalhe itens={[
              ["Paciente", leitoSel.paciente], ["Prontuário", leitoSel.prontuario], ["Sexo", leitoSel.sexo], ["CID", leitoSel.cid],
              ["Internado desde", dataHora(leitoSel.internado_desde)], ["Neste leito desde", dataHora(leitoSel.no_leito_desde)],
              ["Dias internado", leitoSel.dias_internado], ["Situação", leitoSel.situacao], ["Modo ventilatório", leitoSel.modo_ventilatorio],
              ["Motivo do impedimento", leitoSel.motivo_impedimento], ["Impedido desde", dataHora(leitoSel.impedido_desde)],
              ["Reserva para", leitoSel.reserva_paciente], ["Previsão da reserva", dataHora(leitoSel.reserva_previsao)],
            ]} />
          </>
        )}
      </Gaveta>
    </>
  );
}

const ROTULO_SAIDA: Record<string, string> = { alta: "Alta", obito: "Óbito", transferencia: "Transferência externa", evasao: "Evasão", outros: "Outros" };
